import { describe, expect, it } from 'vitest';
import {
  calculateFifoIssue,
  calculateFifoValuation,
  calculateGrossProfit,
  calculateNewWac,
  calculateWacCogs,
} from '../../src/modules/finance/costing.engine.js';

describe('FIFO & WAC Costing Engine (White Box Tests)', () => {
  it('calculates exact FIFO COGS using PDF sample data (100@100 + 100@120, issue 150 = 16000)', () => {
    const layers = [
      { id: 'layer-1', remainingQty: '100.00', unitCost: '100.0000' },
      { id: 'layer-2', remainingQty: '100.00', unitCost: '120.0000' },
    ];

    const result = calculateFifoIssue(layers, 150);

    expect(result.totalIssuedQty).toBe('150.00');
    expect(result.totalCogs).toBe('16000.00');
    expect(result.consumptions).toHaveLength(2);
    expect(result.consumptions[0]).toMatchObject({
      layerId: 'layer-1',
      consumedQty: '100.00',
      remainingAfter: '0.00',
      layerCost: '10000.00',
    });
    expect(result.consumptions[1]).toMatchObject({
      layerId: 'layer-2',
      consumedQty: '50.00',
      remainingAfter: '50.00',
      layerCost: '6000.00',
    });
  });

  it('skips empty FIFO layers and handles exact single-layer consumption', () => {
    const layers = [
      { id: 'empty', remainingQty: '0.00', unitCost: '50.0000' },
      { id: 'active', remainingQty: '40.00', unitCost: '80.0000' },
    ];

    const result = calculateFifoIssue(layers, 25);
    expect(result.totalCogs).toBe('2000.00');
    expect(result.consumptions).toHaveLength(1);
    expect(result.consumptions[0]?.remainingAfter).toBe('15.00');
  });

  it('throws when FIFO layers do not cover requested issue quantity', () => {
    const layers = [{ id: 'l1', remainingQty: '10.00', unitCost: '100.0000' }];
    expect(() => calculateFifoIssue(layers, 20)).toThrow(
      'Not enough FIFO cost layers to cover requested issue quantity',
    );
  });

  it('rejects non-positive FIFO issue quantity', () => {
    expect(() => calculateFifoIssue([], 0)).toThrow('Issue quantity must be greater than zero');
    expect(() => calculateFifoIssue([], -5)).toThrow('Issue quantity must be greater than zero');
  });

  it('calculates exact WAC using PDF sample data ((100*100 + 100*120) / 200 = 110.0000)', () => {
    const newWac = calculateNewWac(100, 100, 100, 120);
    expect(newWac).toBe('110.0000');
  });

  it('sets WAC to received unit cost when existing stock is zero', () => {
    expect(calculateNewWac(0, 0, 50, 95.5)).toBe('95.5000');
  });

  it('rejects invalid WAC inputs', () => {
    expect(() => calculateNewWac(10, 100, 0, 120)).toThrow();
    expect(() => calculateNewWac(10, 100, 5, -10)).toThrow();
  });

  it('calculates WAC COGS, Gross Profit, and FIFO remaining valuation', () => {
    const wacCogs = calculateWacCogs(150, 110);
    expect(wacCogs).toBe('16500.00');

    expect(calculateGrossProfit(24000, 16000)).toBe('8000.00');
    expect(calculateGrossProfit(24000, wacCogs)).toBe('7500.00');

    const valuation = calculateFifoValuation([
      { id: 'l1', remainingQty: '0.00', unitCost: '100.0000' },
      { id: 'l2', remainingQty: '50.00', unitCost: '120.0000' },
    ]);
    expect(valuation).toBe('6000.00');
  });

  it('rejects non-positive WAC COGS issue quantity', () => {
    expect(() => calculateWacCogs(0, 110)).toThrow('Issue quantity must be greater than zero');
  });
});
