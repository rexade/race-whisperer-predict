import type { NormalizationWeights } from './types';
import type { PostPositionCurves } from './index';

export const V44_MODEL_ID = 'v44-joint-2026-09-15';

// Frozen 2026-09-15 joint-calibration model; preserve coefficient precision.
export const V44_WEIGHTS: NormalizationWeights = {
  postPosition: 0.725996900047405,
  shoeType: 2.2119569440409137,
  sulkyType: 2.470322490367536,
  driverPerformance: 1.4457097191449306,
  driverForm: 0.11486072131892164,
  driverEmpirical: 1.8358230014874395,
  trackFamiliarity: 3.795654287646256,
  form: 1.763300500797702,
  distanceAdjustment: 2.9831116394434107,
  raceDistanceAdjustment: 1.556,
  volteStartDistancePenalty: 2.1531563850171707,
  startPoints: 0.0653874307865335,
  placePercentage: 0.5,
  horseWinPercentage: 1.9668108801596518,
  earningsPerStart: 0.304462330288512,
  gallopRisk: 0.684398526536584,
  layoffPenalty: 1.9287179366864713,
  ageFactor: 1.785310769430743,
  genderAdjustment: 0.8265053359669128,
  consistencyFactor: 0,
  trainerPerformance: 0.8067922505577183,
  oddsHistorical: 0.9398636685430382,
  oddsLive: 6.185702715641209,
  betDistribution: 3.836062302803726,
  shoeChange: 3.33332720445469,
};

export const V44_CURVES: PostPositionCurves = {
  auto: {
    1: -0.138, 2: -0.075, 3: -0.150, 4: -0.250, 5: -0.025, 6: -0.050, 7: 0.300,
    8: 0.350, 9: 0.550, 10: 0.750, 11: 0.675, 12: 0.800, 13: 1.000, 14: 0.875,
    15: 0.850,
  },
  volte: {
    1: -0.350, 2: -0.350, 3: -0.125, 4: 0.100, 5: 0.150, 6: -0.075, 7: 0.250,
    8: 0.175, 9: 0.475, 10: 0.450, 11: 0.750, 12: 0.775, 13: 1.000, 14: 0.913,
    15: 0.875,
  },
};
