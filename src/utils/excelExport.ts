import ExcelJS from 'exceljs';
import type { V75RaceResult } from '@/components/v75/types/raceResultTypes';
import { sortByPrediction, predictedSeconds } from '@/components/v75/utils/raceRanking';
import { buildCouponPlan, DEFAULT_BUDGET_KR, type CouponMode, type CouponOptions, type CouponPlan } from '@/components/v75/utils/couponPlan';
import { GAME_TYPE_LABELS, type GameType } from '@/config/game';

export interface AnalysisExportOptions extends CouponOptions { analysisDate?: string }
const colors = { ink: '24292E', muted: '59636E', rule: 'DADEE2', header: '176F68', selected: 'E6F2EF', stripe: 'F4F6F8', warning: '9A5B00' };
const moneyFormat = '#,##0.00" kr"';
const unavailable: Record<Exclude<CouponPlan['status'], 'ready'>, string> = {
  incomplete: 'Ingen komplett kupong: analys eller startfält saknas.',
  infeasible: 'Ingen kupong ryms inom budgeten med valda spikvillkor.',
  'invalid-budget': 'Ingen kupong: budgeten är ogiltig.',
  'invalid-stake': 'Ingen kupong: insatsen gäller inte denna spelform.',
  unsupported: 'Ingen systemkupong för denna spelform.',
  'no-market': 'Ingen kupong: vinnarodds eller streck saknas för minst en häst, så utdelningen kan inte vägas in.',
};
const modeNames: Record<CouponMode, string> = { hit: 'Träffchans', balanced: 'Balans', value: 'Värde' };
const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
const percentage = (value: unknown, divisor: number): number | null => {
  const number = finite(value);
  return number !== null && number >= 0 && number <= divisor ? number / divisor : null;
};
function excelTime(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null;
  const time = value as { minutes?: unknown; seconds?: unknown; tenths?: unknown };
  const parts = [time.minutes, time.seconds, time.tenths].map(finite);
  if (parts.some(p => p === null || p < 0)) return null;
  const seconds = parts[0]! * 60 + parts[1]! + parts[2]! / 10;
  return seconds > 0 ? seconds / 86400 : null;
}
function header(sheet: ExcelJS.Worksheet, row: number, titles: string[]) {
  const heading = sheet.getRow(row);
  heading.values = titles;
  heading.height = 32;
  heading.eachCell(cell => {
    cell.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.header } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = { right: { style: 'thin', color: { argb: 'FFFFFF' } } };
  });
}
function prepareSheet(book: ExcelJS.Workbook, name: string, widths: number[], title: string, titleEnd: string) {
  const sheet = book.addWorksheet(name, { views: [{ state: 'normal', showGridLines: false }],
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  sheet.columns = widths.map(width => ({ width }));
  sheet.properties.defaultRowHeight = 22;
  sheet.getRow(1).height = 9;
  sheet.mergeCells('A2:' + titleEnd + '2');
  sheet.getCell('A2').value = title;
  sheet.getCell('A2').font = { name: 'Arial', size: 16, bold: true, color: { argb: colors.ink } };
  sheet.getCell('A2').alignment = { vertical: 'middle' };
  sheet.getRow(2).height = 32;
  return sheet;
}
function bodyRow(sheet: ExcelJS.Worksheet, index: number, values: ExcelJS.CellValue[], selected = false) {
  const row = sheet.getRow(index);
  row.values = values;
  row.height = 30;
  row.eachCell({ includeEmpty: true }, cell => {
    cell.font = { name: 'Arial', size: 10, color: { argb: colors.ink } };
    cell.alignment = { vertical: 'middle', horizontal: typeof cell.value === 'number' ? 'right' : 'left', wrapText: true, indent: 1 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: selected ? colors.selected : index % 2 === 0 ? colors.stripe : 'FFFFFF' } };
    cell.border = { bottom: { style: 'hair', color: { argb: colors.rule } } };
  });
  return row;
}

/** Snapshot of the same rankings and coupon options shown in the results view. */
export function buildAnalysisWorkbook(races: V75RaceResult[], options: AnalysisExportOptions = {}): ExcelJS.Workbook {
  const { gameType = 'V75', budgetKr = DEFAULT_BUDGET_KR, stake = 1, restrictSingles = false, mode = 'hit', analysisDate } = options;
  const plan = buildCouponPlan(races, { gameType, budgetKr, stake, restrictSingles, mode });
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'TrotAnalyzer';
  workbook.title = GAME_TYPE_LABELS[gameType] + '-analys';
  workbook.calcProperties.fullCalcOnLoad = true;
  const summary = prepareSheet(workbook, 'Översikt', [10, 15, 22, 30, 12, 13, 14, 29], workbook.title, 'D');
  summary.properties.tabColor = { argb: colors.header };
  summary.mergeCells('E2:H2');
  summary.getCell('E2').value = analysisDate && /^\d{4}-\d{2}-\d{2}$/.test(analysisDate) ? new Date(analysisDate + 'T00:00:00Z') : null;
  summary.getCell('E2').numFmt = 'yyyy-mm-dd';
  summary.getCell('E2').alignment = { horizontal: 'right', vertical: 'middle' };
  summary.getCell('E2').font = { name: 'Arial', size: 11, color: { argb: colors.muted } };
  summary.mergeCells('A3:H3');
  summary.getCell('A3').value = [...new Set(races.map(r => r.track).filter(Boolean))].join(' / ');
  summary.getCell('A3').font = { name: 'Arial', size: 10, color: { argb: colors.muted } };
  bodyRow(summary, 5, ['Budget', finite(budgetKr), 'Insatsandel', stake, 'Radpris', plan.status === 'ready' ? plan.rowCostKr : null]);
  bodyRow(summary, 6, ['Rader', null, 'Systemkostnad', null, 'Alla rätt', plan.status === 'ready' ? plan.predictedAllCorrect : null]);
  const valueIndex = plan.status === 'ready' ? plan.valueIndex ?? null : null;
  bodyRow(summary, 7, ['Kupongmål', modeNames[mode], 'Värdeindex', valueIndex, 'Per avdelning',
    valueIndex !== null && plan.status === 'ready' ? Math.pow(valueIndex, 1 / plan.counts.length) : null]);
  ['B5', 'F5', 'D6'].forEach(cell => { summary.getCell(cell).numFmt = moneyFormat; });
  summary.getCell('D7').numFmt = '0.00';
  summary.getCell('F7').numFmt = '0.00';
  summary.getCell('D5').numFmt = '0%';
  summary.getCell('F6').numFmt = '0.00%';
  summary.getCell('B6').numFmt = '#,##0';
  summary.mergeCells('A8:H8');
  summary.getCell('A8').value = plan.status === 'ready'
    ? 'Alla rätt och värdeindex är skattningar, inte verifierade live. Oberoende avdelningar antas. Värdeindex 1,00 = spelarnas snittrad; värdet prissätts med vinnaroddsen mot strecket, före avdrag.'
    : unavailable[plan.status];
  summary.getCell('A8').font = { name: 'Arial', size: 10, color: { argb: plan.status === 'ready' ? colors.muted : colors.warning } };
  summary.mergeCells('A9:H9');
  summary.getCell('A9').value = (restrictSingles ? 'Spikar endast vid odds högst 2,00.' : 'Inget oddsgränsvillkor för spikar.')
    + (stake < 1 ? ' ' + Math.round(stake * 100) + ' % av ordinarie utdelning. Högst 4 000 rader. Utan Boost.' : '');
  summary.getCell('A9').font = { name: 'Arial', size: 10, color: { argb: colors.muted } };
  header(summary, 11, ['Avd', 'Banlopp', 'Bana', 'Valda startnummer', 'Antal', 'Hästar', 'Rank 1, nr', 'Rank 1, häst']);

  races.forEach((race, index) => {
    const ranked = sortByPrediction(race.horses);
    const ordered = [...ranked, ...race.horses.filter(h => !Number.isFinite(predictedSeconds(h)))];
    const chosen = plan.status === 'ready' ? plan.selections[index].numbers : undefined;
    const selected = new Set(chosen);
    const estimates = new Map(plan.status === 'ready' ? plan.legs[index].horses.map(h => [h.startNumber, h]) : []);
    const sheetName = 'Avd ' + (index + 1);
    bodyRow(summary, index + 12, [
      { text: String(index + 1), hyperlink: "#'" + sheetName + "'!A1" }, race.raceNumber, race.track ?? null,
      chosen ? [...chosen].sort((a, b) => a - b).join(', ') : null, chosen?.length ?? null,
      race.horses.length, ranked[0]?.startNumber ?? ranked[0]?.postPosition ?? null, ranked[0]?.horseName ?? null,
    ]);
    summary.getRow(index + 12).height = Math.max(30, 15 * Math.ceil((chosen?.join(', ').length ?? 0) / 28));
    const sheet = prepareSheet(workbook, sheetName,
      [8, 8, 29, 11, 13, 11, 11, 25, 8, 13, 13, 13, 13, 12, 12, 28, 12, 12, 10],
      'Avdelning ' + (index + 1) + ' - ' + (race.track ?? ''), 'H');
    sheet.mergeCells('J2:S2');
    sheet.getCell('J2').value = { text: 'Till översikten', hyperlink: "#'Översikt'!A1" };
    sheet.getCell('J2').font = { name: 'Arial', size: 10, color: { argb: colors.header }, underline: true };
    sheet.mergeCells('A3:S3');
    sheet.getCell('A3').value = 'Banlopp ' + race.raceNumber + '. ' + (race.distance ?? '-') + ' m. '
      + (race.startMethod === 'volte' ? 'Voltstart.' : 'Autostart.') + (!race.analysisComplete ? ' Analys ofullständig.' : '')
      + ' Rangordning enligt appen; osäkra tider får 0,2 s tillägg.';
    sheet.getCell('A3').font = { name: 'Arial', size: 10, color: { argb: colors.muted } };
    header(sheet, 5, ['Rank', 'Nr', 'Häst', 'Kupong', 'Prognos /km', 'Vinnarodds', 'Streck', 'Kusk', 'Spår', 'Grundtid /km', 'Rekord /km', 'Dataunderlag', 'Startpoäng', 'Platsandel', 'Vinstandel', 'Status', 'Modellchans', 'Vinnarchans', 'Värde']);
    ordered.forEach((horse, i) => {
      const number = horse.startNumber ?? horse.postPosition;
      const validTime = Number.isFinite(predictedSeconds(horse));
      const status = !validTime ? 'Prognos saknas' : horse.warning ? 'Varning: ' + horse.warning.message : horse.uncertain ? 'Osäker prognos' : 'OK';
      const estimate = estimates.get(number);
      bodyRow(sheet, i + 6, [validTime ? i + 1 : null, number, horse.horseName, chosen ? (selected.has(number) ? 'Ja' : 'Nej') : null,
        validTime ? predictedSeconds(horse) / 86400 : null, horse.liveOdds && horse.liveOdds > 1 ? finite(horse.liveOdds) : null,
        percentage(horse.betDistribution, 100), horse.driverName || null, horse.postPosition,
        excelTime(horse.rawKmTime ?? horse.modernNormalizedResult?.rawTime), excelTime(horse.bestRecordTime),
        percentage(horse.confidence, 100), finite(horse.statistics?.startPoints), percentage(horse.statistics?.placePercentage, 10000),
        percentage(horse.statistics?.winPercentage, 10000), status,
        estimate ? estimate.probability : null, estimate?.marketProbability ?? null, estimate?.value ?? null,
      ], selected.has(number));
      if (status !== 'OK') sheet.getCell(i + 6, 16).font = { name: 'Arial', size: 10, color: { argb: colors.warning } };
      if (status.length > 40) sheet.getRow(i + 6).height = Math.max(30, Math.ceil(status.length / 26) * 13);
    });
    [5, 10, 11].forEach(col => { sheet.getColumn(col).numFmt = 'm:ss.0'; });
    [7, 12, 14, 15, 17, 18].forEach(col => { sheet.getColumn(col).numFmt = '0.0%'; });
    sheet.getColumn(19).numFmt = '0.00';
    sheet.getColumn(6).numFmt = '0.00';
    sheet.getColumn(13).numFmt = '#,##0';
    sheet.views = [{ state: 'frozen', xSplit: 3, ySplit: 5, showGridLines: false, activeCell: 'D6' }];
    sheet.autoFilter = { from: 'A5', to: 'S' + Math.max(5, ordered.length + 5) };
    const noteRow = ordered.length + 7;
    sheet.mergeCells('A' + noteRow + ':S' + noteRow);
    sheet.getCell('A' + noteRow).value = 'Dataunderlag beskriver historikens täckning, inte vinstchans. Modellchans är kupongens kalibrerade vinstchans. Vinnarchans är vinnaroddsens chans justerad för favorit–långskottseffekten; värde = vinnarchans / streck. Tomma celler betyder att uppgiften saknas. Exporten är en ögonblicksbild.';
    sheet.getCell('A' + noteRow).font = { name: 'Arial', size: 10, color: { argb: colors.muted } };
    // ExcelJS documents A3 as 8, but its PaperSize enum omits that member.
    sheet.pageSetup = { ...sheet.pageSetup, paperSize: 8 as ExcelJS.PaperSize, printTitlesRow: '1:5', printArea: 'A1:S' + noteRow };
  });
  if (plan.status === 'ready') {
    summary.getCell('B6').value = { formula: 'PRODUCT(E12:E' + (races.length + 11) + ')', result: plan.rows };
    summary.getCell('D6').value = { formula: 'ROUND(B6*F5,2)', result: plan.costKr };
    ['B6', 'D6'].forEach(address => { summary.getCell(address).alignment = { vertical: 'middle', horizontal: 'right', indent: 1 }; });
  }
  summary.autoFilter = { from: 'A11', to: 'H' + Math.max(11, races.length + 11) };
  summary.pageSetup.printArea = 'A1:H' + Math.max(12, races.length + 11);
  return workbook;
}

export const analysisWorkbookFilename = (gameType: GameType, analysisDate?: string): string =>
  gameType + '_Analysis_' + (analysisDate || new Date().toISOString().split('T')[0]) + '.xlsx';

export async function exportV75ToExcel(races: V75RaceResult[], analysisDate?: string, gameType: GameType = 'V75', options: CouponOptions = {}) {
  const workbook = buildAnalysisWorkbook(races, { ...options, analysisDate, gameType });
  const data = await workbook.xlsx.writeBuffer();
  const bytes = new Uint8Array(data);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = analysisWorkbookFilename(gameType, analysisDate);
  document.body.appendChild(link);
  try { link.click(); } finally {
    link.remove();
    // Keep the blob alive while the browser starts the download.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
