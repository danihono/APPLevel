// Comparacao de rostos: so conta, sem IA nem Firebase (testado em tests/faceMatching.test.ts).
// Cada rosto vira um vetor de 128 numeros; quanto menor a distancia, mais parecidos.

/** Ate aqui a sugestao ja vem marcada para o professor confirmar. */
export const HIGH_CONFIDENCE_DISTANCE = 0.42;
/** Entre a de cima e esta a sugestao aparece como "talvez" e vem desmarcada. Acima disso: nao identificado. */
export const MAX_MATCH_DISTANCE = 0.54;
/** Se o segundo colocado esta quase tao perto quanto o primeiro (irmaos, por exemplo), vira "talvez". */
export const AMBIGUOUS_MARGIN = 0.05;
/** As fotos cadastradas de uma mesma pessoa precisam se parecer entre si. */
export const SAME_PERSON_DISTANCE = 0.6;

export type FaceConfidence = 'high' | 'low';

export interface FaceCandidate {
  userId: string;
  descriptors: number[][];
}

export interface FaceMatch {
  faceIndex: number;
  userId: string;
  confidence: FaceConfidence;
}

export function faceDistance(left: ArrayLike<number>, right: ArrayLike<number>): number {
  if (left.length === 0 || left.length !== right.length) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) {
    const difference = left[index] - right[index];
    sum += difference * difference;
  }
  return Math.sqrt(sum);
}

/** Distancia ate a foto cadastrada mais parecida. */
export function distanceToPerson(face: ArrayLike<number>, descriptors: number[][]): number {
  return descriptors.reduce(
    (closest, descriptor) => Math.min(closest, faceDistance(face, descriptor)),
    Number.POSITIVE_INFINITY,
  );
}

/**
 * Liga cada rosto da foto a no maximo um aluno, e cada aluno a no maximo um rosto: os pares mais
 * parecidos escolhem primeiro. Rosto sem ninguem parecido fica de fora (nao identificado).
 */
export function matchFaces(faces: Array<ArrayLike<number>>, candidates: FaceCandidate[]): FaceMatch[] {
  const distances = faces.map((face) => candidates.map((candidate) => distanceToPerson(face, candidate.descriptors)));
  const pairs = distances
    .flatMap((row, faceIndex) => row.map((distance, candidateIndex) => ({ faceIndex, candidateIndex, distance })))
    .filter((pair) => pair.distance <= MAX_MATCH_DISTANCE)
    .sort((left, right) => left.distance - right.distance);

  const usedFaces = new Set<number>();
  const usedCandidates = new Set<number>();
  const matches: FaceMatch[] = [];

  for (const { faceIndex, candidateIndex, distance } of pairs) {
    if (usedFaces.has(faceIndex) || usedCandidates.has(candidateIndex)) {
      continue;
    }
    usedFaces.add(faceIndex);
    usedCandidates.add(candidateIndex);

    // Compara com todos os outros alunos, inclusive os ja usados: a duvida existe do mesmo jeito.
    const runnerUp = distances[faceIndex].reduce(
      (closest, other, index) => (index === candidateIndex ? closest : Math.min(closest, other)),
      Number.POSITIVE_INFINITY,
    );
    matches.push({
      faceIndex,
      userId: candidates[candidateIndex].userId,
      confidence: distance <= HIGH_CONFIDENCE_DISTANCE && runnerUp - distance >= AMBIGUOUS_MARGIN ? 'high' : 'low',
    });
  }

  return matches.sort((left, right) => left.faceIndex - right.faceIndex);
}
