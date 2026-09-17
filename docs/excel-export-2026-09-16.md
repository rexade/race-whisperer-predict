# Excel export verification, 2026-09-16

## Scope

Updated the application's downloadable workbook. Shared coupon state now supplies both
the results UI and export, including budget, stake and single-selection restrictions.
Canonical prediction ranking replaces stale stored ranks. Data coverage replaces the
incorrect confidence-multiplier percentage. Model and coupon algorithms are unchanged.

The original Downloads/V86_Analysis_2026-09-16.xlsx was inspected, not modified.
The output sample is a NEW analysis snapshot, not a reconstruction of its old predictions.

## Verification

- AI Runtime Harness: analysed V86 2026-09-16 through the main application, entered
  budget 150,50, and clicked the real Excel export button.
- Read back the actual browser download: nine worksheets, 85 horses, budget 150.50,
  ordinary stake, row price 0.25, 576 rows, total cost 144.00.
- All eight selected-number sets match the visible coupon and workbook detail rows:
  1/3/5; 3; 1/4/5; 1/2/7/9; 3/7; 5/7; 6/11; 1/6.
- Artifact Tool imported and rendered all nine worksheets; inspected the rendered
  summary and every race sheet. ExcelJS reopened the downloaded file and verified
  cached formula results, selections, native time values, filters and frozen rows.
- 467 tests passed across 55 test files. Export tests cover all four supported stake
  fractions, zero/missing values, invalid coupons, canonical ranking, input immutability,
  workbook serialization, links and literal text safety.
- Application TypeScript check and Vite production build passed.

## Artifacts And Limits

- Sample: outputs/excel-export-2026-09-16/V86_Analysis_2026-09-16.xlsx
- Render/check scripts: reports/excel-export-2026-09-16/
- ExcelJS is lazy-loaded on export, approximately 260 kB gzip in its own chunk.
  Build still warns about chunk size, browser data age and the existing driver-rating import.
- Native Microsoft Excel rendering was not tested. Browser download, workbook readback
  and Artifact Tool rendering were tested. Reduced stakes are unit-tested, not a second
  end-to-end browser download in this check.
- Development dependency discovery caused one Vite reload on the first export attempt;
  after dependency optimization, two real downloads succeeded.
- Local application remains at http://127.0.0.1:5184/. No deployment performed.
