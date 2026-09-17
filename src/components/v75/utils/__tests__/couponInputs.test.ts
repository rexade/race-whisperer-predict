// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { isEditingControl, parseCouponBudget } from '../couponInputs';

describe('coupon inputs and keyboard ownership', () => {
  it('accepts whole kronor and Swedish or dot decimals', () => {
    for (const [text, expected] of [['250', 250], [' 150,50 ', 150.5], ['150.50', 150.5], ['0,50', 0.5]] as const) {
      expect(parseCouponBudget(text)).toBe(expected);
    }
    for (const text of ['', '250kr', '1e3', '10.999', '1,2,3', '-50']) expect(parseCouponBudget(text)).toBeNaN();
  });
  it('leaves menu, radio, input and dialog keys to their own controls', () => {
    for (const tag of ['input', 'textarea', 'select', 'button']) expect(isEditingControl(document.createElement(tag))).toBe(true);
    for (const role of ['dialog', 'combobox', 'radio', 'slider', 'tab', 'menu']) {
      const parent = document.createElement('div');
      parent.setAttribute('role', role);
      const child = document.createElement('span');
      parent.append(child);
      expect(isEditingControl(child)).toBe(true);
    }
    expect(isEditingControl(document.body)).toBe(false);
  });
});
