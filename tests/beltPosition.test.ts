import assert from 'node:assert/strict';
import test from 'node:test';
import { getUnitAttendanceCount } from '../attendanceUtils';
import { resolveBeltPosition, resolveProgressionTargets } from '../functions/src/services/progression';

// Ao somar as unidades, o total do aluno cresce e o marco da faixa anda junto (ensureAllUnitsTotals):
// o progresso do grau e da faixa tem de continuar igual.
const progressOf = (belt: string, stripes: number, total: number, options: Parameters<typeof resolveProgressionTargets>[4]) => {
  const { currentStripeProgress, classesToNextStripe, currentBeltProgress, totalClassesToNextBelt } =
    resolveProgressionTargets(belt, stripes, total, undefined, options);
  return { currentStripeProgress, classesToNextStripe, currentBeltProgress, totalClassesToNextBelt };
};

test('somar aulas de outra unidade preserva o progresso e a aula seguinte soma 1', () => {
  for (const belt of ['white', 'blue', 'purple', 'brown', 'gray']) {
    for (const stripes of [0, 1, 3, 4]) {
      for (const attendances of [0, 7, 40, 180, 600]) {
        for (const bonus of [0, 25, 300]) {
          for (const marker of [null, 0, 30]) {
            const options = {
              birthDate: belt === 'gray' ? '2018-01-01' : '1990-01-01',
              attendanceCountBonus: bonus,
              attendanceCountAtBeltStart: marker,
            };
            const before = attendances + bonus;
            const after = before + 53;
            const { position } = resolveBeltPosition(belt, stripes, before, undefined, options);
            const moved = { ...options, attendanceCountAtBeltStart: after - position };
            const label = JSON.stringify({ belt, stripes, attendances, bonus, marker });

            const expected = progressOf(belt, stripes, before, options);
            assert.deepEqual(progressOf(belt, stripes, after, moved), expected, label);
            assert.equal(
              progressOf(belt, stripes, after + 1, moved).currentStripeProgress,
              Math.min(expected.currentStripeProgress + 1, expected.classesToNextStripe),
              label,
            );
          }
        }
      }
    }
  }
});

test('ranking da academia usa so as presencas da unidade ativa', () => {
  assert.equal(getUnitAttendanceCount({ attendanceCount: 30, unitAttendanceCount: 12 }), 12);
  assert.equal(getUnitAttendanceCount({ attendanceCount: 30, unitAttendanceCount: 0 }), 0);
  assert.equal(getUnitAttendanceCount({ attendanceCount: 30 }), 30);
  assert.equal(getUnitAttendanceCount({}), 0);
});
