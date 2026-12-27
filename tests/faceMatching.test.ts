import assert from 'node:assert/strict';
import test from 'node:test';
import {
  faceDistance,
  HIGH_CONFIDENCE_DISTANCE,
  MAX_MATCH_DISTANCE,
  matchFaces,
} from '../functions/src/services/faceMatching';

// Vetores curtos de proposito: a conta nao depende do tamanho.
const person = (userId: string, ...points: number[]) => ({ userId, descriptors: points.map((point) => [point, 0]) });
const face = (point: number) => [point, 0];

test('distancia e euclidiana e tamanhos diferentes nunca combinam', () => {
  assert.equal(faceDistance([0, 0], [3, 4]), 5);
  assert.equal(faceDistance([0, 0], [0, 0, 0]), Infinity);
  assert.equal(faceDistance([], []), Infinity);
});

test('usa a foto cadastrada mais parecida', () => {
  assert.deepEqual(matchFaces([face(10)], [person('ana', 0, 10.1), person('bia', 20)]), [
    { faceIndex: 0, userId: 'ana', confidence: 'high' },
  ]);
});

test('rosto de quem nao esta cadastrado fica sem sugestao', () => {
  assert.deepEqual(matchFaces([face(MAX_MATCH_DISTANCE + 0.01)], [person('ana', 0)]), []);
});

test('parecido, mas longe do corte de alta confianca, vira talvez', () => {
  const [match] = matchFaces([face(HIGH_CONFIDENCE_DISTANCE + 0.02)], [person('ana', 0)]);
  assert.equal(match.confidence, 'low');
});

test('dois alunos quase iguais (irmaos) viram talvez', () => {
  const [match] = matchFaces([face(0.1)], [person('ana', 0), person('bia', 0.22)]);
  assert.deepEqual(match, { faceIndex: 0, userId: 'ana', confidence: 'low' });
});

test('um aluno nunca aparece em dois rostos: fica com o mais parecido', () => {
  const matches = matchFaces([face(0.3), face(0.1)], [person('ana', 0)]);
  assert.deepEqual(matches.map((match) => [match.faceIndex, match.userId]), [[1, 'ana']]);
});

test('sem rostos ou sem cadastrados nao quebra', () => {
  assert.deepEqual(matchFaces([], [person('ana', 0)]), []);
  assert.deepEqual(matchFaces([face(1)], []), []);
});
