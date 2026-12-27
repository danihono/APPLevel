import { dirname, join } from 'node:path';
import type * as FaceApi from '@vladmandic/face-api';

// Reconhecimento facial dentro da propria Cloud Function: nenhuma foto sai para servico de terceiros
// e nao ha custo por foto. Os modelos vem no pacote npm (licenca MIT).
//
// Tudo aqui e carregado sob demanda. As functions dividem o mesmo codigo, e o TensorFlow no topo do
// arquivo deixaria a partida de TODAS elas mais lenta.

/** Trocar o modelo invalida os vetores ja gravados: mude a versao e os alunos cadastram de novo. */
export const FACE_MODEL_VERSION = 'face-api-1';

const MAX_IMAGE_SIDE = 2560;
const MAX_INPUT_PIXELS = 50_000_000;
const TILE_SIZE = 960;
const TILE_OVERLAP = 240;
const MIN_DETECTION_SCORE = 0.5;
/** Rosto menor que isso (px) nao tem detalhe para identificar ninguem. */
const MIN_FACE_SIDE = 28;
const MAX_FACES = 80;
/** Graus. Abaixo disso girar so borra a imagem. */
const MIN_TILT_TO_STRAIGHTEN = 4;

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedFace {
  /** Posicao em fracao da imagem (0..1), para a tela recortar o rosto da foto local. */
  box: FaceBox;
  /** Menor lado do rosto, em pixels da imagem analisada. */
  side: number;
  descriptor: number[];
}

interface RawImage {
  data: Buffer;
  width: number;
  height: number;
}

interface ScoredBox extends FaceBox {
  score: number;
}

type FaceApiModule = typeof FaceApi;
type SharpFactory = typeof import('sharp').default;

export class InvalidImageError extends Error {}

let enginePromise: Promise<FaceApiModule> | undefined;

async function loadEngine(): Promise<FaceApiModule> {
  const wasm = require('@tensorflow/tfjs-backend-wasm') as { setWasmPaths: (path: string) => void };
  wasm.setWasmPaths(`${dirname(require.resolve('@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm'))}/`);
  const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js') as FaceApiModule;
  const tf = faceapi.tf as unknown as { setBackend: (name: string) => Promise<boolean>; ready: () => Promise<void> };
  await tf.setBackend('wasm');
  await tf.ready();

  const modelPath = join(dirname(require.resolve('@vladmandic/face-api/package.json')), 'model');
  await Promise.all([
    faceapi.nets.ssdMobilenetv1.loadFromDisk(modelPath),
    faceapi.nets.faceLandmark68Net.loadFromDisk(modelPath),
    faceapi.nets.faceRecognitionNet.loadFromDisk(modelPath),
  ]);
  return faceapi;
}

function getEngine(): Promise<FaceApiModule> {
  enginePromise ??= loadEngine().catch((error) => {
    // Nao guarda a falha: a proxima chamada tenta carregar de novo.
    enginePromise = undefined;
    throw error;
  });
  return enginePromise;
}

function getSharp(): SharpFactory {
  return require('sharp') as SharpFactory; // CommonJS: o modulo e a propria funcao
}

async function decodeImage(image: Buffer): Promise<RawImage> {
  try {
    const { data, info } = await getSharp()(image, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({ width: MAX_IMAGE_SIDE, height: MAX_IMAGE_SIDE, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) {
      throw new Error(`canais inesperados: ${info.channels}`);
    }
    return { data, width: info.width, height: info.height };
  } catch (error) {
    throw new InvalidImageError(error instanceof Error ? error.message : String(error));
  }
}

function clampBox(box: FaceBox, image: RawImage): FaceBox {
  const x = Math.min(Math.max(0, Math.floor(box.x)), image.width - 1);
  const y = Math.min(Math.max(0, Math.floor(box.y)), image.height - 1);
  return {
    x,
    y,
    width: Math.max(1, Math.min(image.width, Math.ceil(box.x + box.width)) - x),
    height: Math.max(1, Math.min(image.height, Math.ceil(box.y + box.height)) - y),
  };
}

function cropTensor(faceapi: FaceApiModule, image: RawImage, box: FaceBox) {
  const row = box.width * 3;
  const pixels = new Uint8Array(row * box.height);
  for (let line = 0; line < box.height; line += 1) {
    const start = ((box.y + line) * image.width + box.x) * 3;
    pixels.set(image.data.subarray(start, start + row), line * row);
  }
  return faceapi.tf.tensor3d(pixels, [box.height, box.width, 3], 'int32');
}

function overlap(left: FaceBox, right: FaceBox): number {
  const width = Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x);
  const height = Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y);
  if (width <= 0 || height <= 0) {
    return 0;
  }
  // Sobre a MENOR caixa: um rosto cortado na borda do pedaco fica dentro do rosto inteiro.
  return (width * height) / Math.min(left.width * left.height, right.width * right.height);
}

function tileStarts(length: number): number[] {
  if (length <= TILE_SIZE) {
    return [0];
  }
  const count = Math.ceil((length - TILE_OVERLAP) / (TILE_SIZE - TILE_OVERLAP));
  return Array.from({ length: count }, (_, index) => Math.round((index * (length - TILE_SIZE)) / (count - 1)));
}

/** A imagem inteira acha os rostos grandes; os pedacos acham os pequenos, do fundo do grupo. */
function detectionAreas(image: RawImage): FaceBox[] {
  const areas: FaceBox[] = [{ x: 0, y: 0, width: image.width, height: image.height }];
  if (Math.max(image.width, image.height) <= TILE_SIZE) {
    return areas;
  }
  for (const y of tileStarts(image.height)) {
    for (const x of tileStarts(image.width)) {
      areas.push({ x, y, width: Math.min(TILE_SIZE, image.width), height: Math.min(TILE_SIZE, image.height) });
    }
  }
  return areas;
}

async function detectBoxes(faceapi: FaceApiModule, image: RawImage): Promise<ScoredBox[]> {
  const options = new faceapi.SsdMobilenetv1Options({ minConfidence: MIN_DETECTION_SCORE, maxResults: MAX_FACES });
  const found: ScoredBox[] = [];

  for (const area of detectionAreas(image)) {
    const tensor = cropTensor(faceapi, image, area);
    try {
      for (const detection of await faceapi.detectAllFaces(tensor as never, options)) {
        const { x, y, width, height } = detection.box;
        found.push({ x: area.x + x, y: area.y + y, width, height, score: detection.score });
      }
    } finally {
      tensor.dispose();
    }
  }

  // Maior primeiro: entre o rosto inteiro e o pedaco dele, fica o inteiro.
  const kept: ScoredBox[] = [];
  for (const box of found.sort((left, right) => right.width * right.height - left.width * left.height)) {
    if (Math.min(box.width, box.height) >= MIN_FACE_SIDE && !kept.some((other) => overlap(box, other) > 0.6)) {
      kept.push(box);
    }
  }
  return kept.sort((left, right) => right.score - left.score).slice(0, MAX_FACES);
}

async function findLandmarks(faceapi: FaceApiModule, image: RawImage, box: FaceBox): Promise<FaceApi.FaceLandmarks68> {
  const tensor = cropTensor(faceapi, image, box);
  try {
    return await faceapi.nets.faceLandmark68Net.detectLandmarks(tensor as never) as FaceApi.FaceLandmarks68;
  } finally {
    tensor.dispose();
  }
}

/** Inclinacao da cabeca em graus, pela linha dos olhos. */
function headTilt(landmarks: FaceApi.FaceLandmarks68): number {
  const center = (points: FaceApi.Point[]) => ({
    x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
    y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
  });
  const left = center(landmarks.getLeftEye());
  const right = center(landmarks.getRightEye());
  return (Math.atan2(right.y - left.y, right.x - left.x) * 180) / Math.PI;
}

/** Recorta uma folga em volta do rosto e gira para os olhos ficarem na horizontal. */
async function straightenFace(image: RawImage, box: FaceBox, tilt: number): Promise<{ image: RawImage; box: FaceBox }> {
  const margin = Math.round(Math.max(box.width, box.height) * 0.5);
  const area = clampBox(
    { x: box.x - margin, y: box.y - margin, width: box.width + margin * 2, height: box.height + margin * 2 },
    image,
  );
  const { data, info } = await getSharp()(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
    .extract({ left: area.x, top: area.y, width: area.width, height: area.height })
    .rotate(-tilt, { background: '#808080' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  // O giro e em torno do centro do recorte e aumenta a moldura: leva o centro do rosto junto.
  const radians = (-tilt * Math.PI) / 180;
  const dx = box.x + box.width / 2 - (area.x + area.width / 2);
  const dy = box.y + box.height / 2 - (area.y + area.height / 2);
  const centerX = info.width / 2 + dx * Math.cos(radians) - dy * Math.sin(radians);
  const centerY = info.height / 2 + dx * Math.sin(radians) + dy * Math.cos(radians);
  const rotated = { data, width: info.width, height: info.height };
  return {
    image: rotated,
    box: clampBox({ x: centerX - box.width / 2, y: centerY - box.height / 2, width: box.width, height: box.height }, rotated),
  };
}

async function describeFace(faceapi: FaceApiModule, original: RawImage, detected: FaceBox): Promise<number[]> {
  let image = original;
  let box = clampBox(detected, original);
  let landmarks = await findLandmarks(faceapi, image, box);

  // O modelo compara rostos em pe. Cabeca inclinada (comum em foto de grupo) e endireitada antes.
  const tilt = headTilt(landmarks);
  if (Math.abs(tilt) >= MIN_TILT_TO_STRAIGHTEN && Math.abs(tilt) <= 60) {
    ({ image, box } = await straightenFace(original, box, tilt));
    landmarks = await findLandmarks(faceapi, image, box);
  }

  const inner = landmarks.align();
  const aligned = clampBox({ x: box.x + inner.x, y: box.y + inner.y, width: inner.width, height: inner.height }, image);
  const tensor = cropTensor(faceapi, image, aligned);
  try {
    const descriptor = await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(tensor as never) as Float32Array;
    return Array.from(descriptor);
  } finally {
    tensor.dispose();
  }
}

/** Moldura em volta da imagem. O detector nao acha rosto que ocupa a foto toda (selfie de perto). */
async function addFrame(image: RawImage, frame: number): Promise<RawImage> {
  const { data, info } = await getSharp()(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
    .extend({ top: frame, bottom: frame, left: frame, right: frame, background: '#808080' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Todos os rostos da imagem, da esquerda para a direita. Lanca InvalidImageError se nao for imagem. */
export async function analyzeFaces(imageBytes: Buffer): Promise<DetectedFace[]> {
  const original = await decodeImage(imageBytes);
  const faceapi = await getEngine();
  let image = original;
  let frame = 0;
  let boxes = await detectBoxes(faceapi, image);
  if (boxes.length === 0) {
    frame = Math.round(Math.max(original.width, original.height) / 2);
    image = await addFrame(original, frame);
    boxes = await detectBoxes(faceapi, image);
  }

  const faces: DetectedFace[] = [];
  for (const box of boxes.sort((left, right) => left.x - right.x)) {
    const area = clampBox({ ...box, x: box.x - frame, y: box.y - frame }, original);
    faces.push({
      box: {
        x: area.x / original.width,
        y: area.y / original.height,
        width: area.width / original.width,
        height: area.height / original.height,
      },
      side: Math.min(area.width, area.height),
      descriptor: await describeFace(faceapi, image, box),
    });
  }
  return faces;
}
