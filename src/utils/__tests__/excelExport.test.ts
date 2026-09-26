// @vitest-environment node
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import type { V75HorseResult, V75RaceResult } from '@/components/v75/types/raceResultTypes';
import { analysisWorkbookFilename, buildAnalysisWorkbook } from '../excelExport';
import { buildCouponPlan } from '@/components/v75/utils/couponPlan';

const races = (): V75RaceResult[] => Array.from({ length: 8 }, (_, i) => ({
  raceId: 'race-' + i, raceNumber: 7, track: i % 2 ? 'Solvalla' : 'Jägersro', distance: 2140,
  startMethod: 'auto', name: 'Race', prize: 0, analysisComplete: true,
  horses: Array.from({ length: 6 }, (_, n) => ({
    raceId: 'race-' + i, raceNumber: 7, horseId: n + 1, horseName: 'Häst ' + (n + 1),
    startNumber: n + 1, postPosition: n === 0 ? 9 : n + 1, driverName: 'Kusk',
    track: 'Jägersro', distance: 2140, startMethod: 'auto', rank: 99, finalScore: 999,
    confidence: 0, confidenceMultiplier: 1, liveOdds: 4, betDistribution: 0,
    statistics: { startPoints: 0, placePercentage: 0, winPercentage: 2500, earningsPerStart: 0 },
    modernNormalizedResult: { modernNormalizedTime: { minutes: 1, seconds: 12 + n, tenths: 0 } },
  })) as V75HorseResult[],
}));

describe('Excel analysis export', () => {
  it('puts the overview first, uses leg identity and separates start number from gate', () => {
    const book = buildAnalysisWorkbook(races(), { gameType: 'V86', analysisDate: '2026-09-16' });
    expect(book.worksheets.map(s => s.name)).toEqual(['Översikt', ...Array.from({ length: 8 }, (_, i) => 'Avd ' + (i + 1))]);
    expect(book.getWorksheet('Avd 1')!.getCell('B6').value).toBe(1);
    expect(book.getWorksheet('Avd 1')!.getCell('I6').value).toBe(9);
    expect(book.getWorksheet('Översikt')!.getCell('B12').value).toBe(7);
    expect(book.getWorksheet('Översikt')!.getCell('B13').value).toBe(7);
    expect(book.getWorksheet('Översikt')!.getCell('C13').value).toBe('Solvalla');
    expect(book.getWorksheet('Översikt')!.getCell('E2').value).toEqual(new Date('2026-09-16T00:00:00Z'));
  });

  it.each([1, 0.7, 0.5, 0.3] as const)('exports the actual budget, %s stake and matching selected start numbers', stake => {
    const data = races();
    const options = { gameType: 'V85' as const, budgetKr: 150.5, stake };
    const plan = buildCouponPlan(data, options);
    if (plan.status !== 'ready') throw Error('Expected coupon');
    const book = buildAnalysisWorkbook(data, options);
    const summary = book.getWorksheet('Översikt')!;
    expect(summary.getCell('B5').value).toBe(150.5);
    expect(summary.getCell('D5').value).toBe(stake);
    expect(summary.getCell('B6').result).toBe(plan.rows);
    expect(summary.getCell('D6').result).toBe(plan.costKr);
    expect(summary.getCell('F5').value).toBe(plan.rowCostKr);
    expect(summary.getCell('F6').value).toBe(plan.predictedAllCorrect);
    data.forEach((race, i) => {
      expect(summary.getCell(i + 12, 5).value).toBe(plan.counts[i]);
      const sheet = book.getWorksheet('Avd ' + (i + 1))!;
      const selected = race.horses.flatMap((_, n) => sheet.getCell(n + 6, 4).value === 'Ja' ? [sheet.getCell(n + 6, 2).value] : []);
      expect(selected).toEqual(plan.selections[i].numbers);
    });
  });

  it('sorts by the app ranking including uncertainty, ignoring stale rank and finalScore', () => {
    const data = races();
    data[0].horses[0].uncertain = true;
    data[0].horses[1].modernNormalizedResult.modernNormalizedTime.seconds = 12.1;
    const book = buildAnalysisWorkbook(data, { gameType: 'V86' });
    const sheet = book.getWorksheet('Avd 1')!;
    expect(sheet.getCell('B6').value).toBe(2);
    expect(sheet.getCell('A6').value).toBe(1);
    expect(sheet.getCell('A7').value).toBe(2);
    expect(data[0].horses[0].startNumber).toBe(1);
    expect(data[0].horses[0].rank).toBe(99);
  });

  it('keeps numeric zeros, times and percentages, without mistaking the multiplier for confidence', () => {
    const data = races();
    const sheet = buildAnalysisWorkbook(data, { gameType: 'V86' }).getWorksheet('Avd 1')!;
    expect(sheet.getCell('E6').value).toBeCloseTo(72 / 86400);
    expect(sheet.getCell('E6').numFmt).toBe('m:ss.0');
    expect(sheet.getCell('G6').value).toBe(0);
    expect(sheet.getCell('L6').value).toBe(0);
    expect(sheet.getCell('M6').value).toBe(0);
    expect(sheet.getCell('N6').value).toBe(0);
    expect(sheet.getCell('O6').value).toBe(0.25);
    delete data[0].horses[0].confidence;
    const missing = buildAnalysisWorkbook(data, { gameType: 'V86' }).getWorksheet('Avd 1')!;
    expect(missing.getCell('L6').value).toBeNull();
  });

  it('retains unpredicted horses and never exports a stale or default coupon for an invalid field/budget', () => {
    const data = races();
    delete data[0].horses[0].modernNormalizedResult;
    const book = buildAnalysisWorkbook(data, { gameType: 'V86' });
    expect(book.getWorksheet('Avd 1')!.getCell('C11').value).toBe('Häst 1');
    expect(book.getWorksheet('Avd 1')!.getCell('A11').value).toBeNull();
    expect(book.getWorksheet('Avd 1')!.getCell('P11').value).toBe('Prognos saknas');
    expect(book.getWorksheet('Översikt')!.getCell('B6').value).toBeNull();
    expect(book.getWorksheet('Översikt')!.getCell('A8').text).toContain('Ingen komplett kupong');
    const invalid = buildAnalysisWorkbook(races(), { gameType: 'V86', budgetKr: NaN });
    expect(invalid.getWorksheet('Översikt')!.getCell('D6').value).toBeNull();
    expect(invalid.getWorksheet('Avd 1')!.getCell('D6').value).toBeNull();
  });

  it('preserves filters, frozen headers, links, styles and cached formulas in the actual xlsx', async () => {
    const data = races();
    data[0].horses[0].horseName = '=1+1';
    const book = buildAnalysisWorkbook(data, { gameType: 'V86' });
    const bytes = await book.xlsx.writeBuffer();
    const reopened = new ExcelJS.Workbook();
    await reopened.xlsx.load(bytes);
    const sheet = reopened.getWorksheet('Avd 1')!;
    expect(sheet.getCell('C6').value).toBe('=1+1');
    expect(sheet.getCell('C6').type).toBe(ExcelJS.ValueType.String);
    expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 5, xSplit: 3 });
    expect(sheet.autoFilter).toBe('A5:S11');
    expect(sheet.getCell('A5').font.bold).toBe(true);
    expect(sheet.getCell('D6').fill).toMatchObject({ fgColor: { argb: 'E6F2EF' } });
    expect(reopened.getWorksheet('Översikt')!.getCell('B6').formula).toBe('PRODUCT(E12:E19)');
    expect(reopened.getWorksheet('Översikt')!.getCell('D6').result).toBeGreaterThan(0);
    expect(reopened.getWorksheet('Översikt')!.getCell('A12').value).toMatchObject({ hyperlink: "#'Avd 1'!A1" });
  });

  it('exports the coupon goal, value index and each horse\'s model chance and value', () => {
    const data = races().map(race => ({ ...race, horses: race.horses.map((h, n) => ({ ...h, betDistribution: [60, 10, 10, 8, 7, 5][n] })) }));
    const options = { gameType: 'V85' as const, mode: 'value' as const };
    const plan = buildCouponPlan(data, options);
    if (plan.status !== 'ready' || plan.valueIndex === undefined) throw Error('Expected coupon');
    const book = buildAnalysisWorkbook(data, options);
    const summary = book.getWorksheet('Översikt')!;
    expect(summary.getCell('B7').value).toBe('Värde');
    expect(summary.getCell('D7').value).toBe(plan.valueIndex);
    expect(summary.getCell('F7').value).toBeCloseTo(Math.pow(plan.valueIndex, 1 / 8), 12);
    data.forEach((race, i) => {
      const sheet = book.getWorksheet('Avd ' + (i + 1))!;
      const selected = race.horses.flatMap((_, n) => sheet.getCell(n + 6, 4).value === 'Ja' ? [sheet.getCell(n + 6, 2).value] : []);
      expect(selected).toEqual(plan.selections[i].numbers);
      plan.legs[i].horses.forEach((horse, n) => {
        expect(sheet.getCell(n + 6, 17).value).toBe(horse.probability);
        expect(sheet.getCell(n + 6, 18).value).toBe(horse.marketProbability);
        expect(sheet.getCell(n + 6, 19).value).toBe(horse.value);
      });
    });
    const plain = buildAnalysisWorkbook(races(), { gameType: 'V85' });
    expect(plain.getWorksheet('Översikt')!.getCell('B7').value).toBe('Träffchans');
    expect(plain.getWorksheet('Översikt')!.getCell('D7').value).toBeNull();
    expect(plain.getWorksheet('Avd 1')!.getCell('S6').value).toBeNull();
  });

  it('uses the analyzed game type and date in the filename', () => {
    expect(analysisWorkbookFilename('V86', '2026-09-16')).toBe('V86_Analysis_2026-09-16.xlsx');
  });
});
