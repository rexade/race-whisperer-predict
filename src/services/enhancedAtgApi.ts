import { log } from '@/lib/logger';
import { extractHorseData } from './v75CalendarApi';

export interface EnhancedHorseData {
  horseKey?: string;
  horseId: number;
  name: string;
  startNumber?: number;
  scratched?: boolean;
  age?: number;
  birthYear?: number;
  sex?: string;
  liveOdds?: number;
  betDistribution?: number;
  postPosition: number;
  distance: number;
  startMethod: string;
  shoes: {
    front?: boolean;
    back?: boolean;
    frontChanged?: boolean;
    backChanged?: boolean;
    reported?: boolean;
  };
  sulky: {
    type: string;
    reported?: boolean;
  };
  homeTrack: string;
  statistics: {
    startPoints: number;
    earningsPerStart: number;
    placePercentage: number;
    winPercentage: number;
  };
  driver: {
    firstName: string;
    lastName: string;
    winPercentage: number;
    winPercentage2025: number;
    experience: number;
  };
  trainer?: {
    firstName: string;
    lastName: string;
    winPercentage: number;
    winPercentage2025: number;
  };
  rawTime?: number;
}

export interface EnhancedRaceData {
  raceId: string;
  raceNumber: number;
  distance: number;
  startMethod: string;
  track: string;
  // Enhanced race-level data fields
  name: string;
  date: string;
  prize: number;
  raceType?: string; // New field for race type/classification
  startTime?: string; // New field for race start time
  horses: EnhancedHorseData[];
  dataQuality: {
    hasValidPostPositions: boolean;
    duplicatePositions: number[];
    missingData: string[];
  };
}

/**
 * ENHANCED: Fetch enhanced race data with comprehensive sulky debugging
 */
export const fetchEnhancedRaceData = async (raceId: string): Promise<EnhancedRaceData> => {
  log.debug(`Fetching enhanced race data for: ${raceId}`);

  try {
    const response = await fetch(`/api/atg/races/${raceId}`);

    if (!response.ok) {
      throw new Error(`Failed to fetch race data: ${response.statusText}`);
    }

    const data = await response.json();
    log.debug("ATG Race Data received:", {
      raceId: data.id,
      startsCount: data.starts?.length || 0,
      distance: data.distance,
      startMethod: data.startMethod,
      name: data.name,
      date: data.date,
      prize: data.prize,
      raceType: data.raceType,
      startTime: data.startTime
    });

    // ENHANCED: Comprehensive sulky analysis for enhanced API
    if (data.starts && data.starts.length > 0) {
      log.debug(`Enhanced API sulky debug for race ${raceId}:`);

      // Log the entire structure of the first few horses to understand API format
      for (let j = 0; j < Math.min(3, data.starts.length); j++) {
        const start = data.starts[j];
        log.debug(`Enhanced API - Horse ${j + 1} (${start.horse?.name}) COMPLETE STRUCTURE:`, {
          fullStart: JSON.stringify(start, null, 2),
          horse: start.horse,
          horseSulky: start.horse?.sulky,
          startSulky: start.sulky,
          equipment: start.equipment,
          equipmentSulky: start.equipment?.sulky,
          driver: start.driver,
          driverSulky: start.driver?.sulky
        });
      }

      // Check for sulky data across all horses
      const sulkyAnalysis = data.starts.map((start: any, index: number) => {
        const possibleSulkyPaths = {
          horseSulky: start.horse?.sulky,
          startSulky: start.sulky,
          equipmentSulky: start.equipment?.sulky,
          driverSulky: start.driver?.sulky,
          horseSulkyType: start.horse?.sulky?.type,
          startSulkyType: start.sulky?.type,
          equipmentSulkyType: start.equipment?.sulky?.type,
          horseSulkyTypeCode: start.horse?.sulky?.type?.code,
          startSulkyTypeCode: start.sulky?.type?.code,
          equipmentSulkyTypeCode: start.equipment?.sulky?.type?.code
        };

        return {
          horseIndex: index,
          horseName: start.horse?.name,
          sulkyPaths: possibleSulkyPaths,
          foundSulkyData: Object.values(possibleSulkyPaths).some(val => val !== undefined && val !== null)
        };
      });

      log.debug(`Enhanced API sulky analysis for race ${raceId}:`, sulkyAnalysis);

      // Count horses with sulky data
      const horsesWithSulky = sulkyAnalysis.filter((h: { foundSulkyData: boolean }) => h.foundSulkyData).length;
      log.debug(`Enhanced API sulky summary: ${horsesWithSulky}/${data.starts.length} horses have sulky data`);
    }

    // Extract race information including enhanced fields
    const raceInfo = {
      raceId: data.id,
      raceNumber: data.number,
      distance: data.distance,
      startMethod: data.startMethod,
      track: data.track.name,
      // Extract enhanced race data
      name: data.name || "Unknown Race",
      date: data.date || "Unknown Date",
      prize: data.prize || 0,
      raceType: data.raceType || data.sport || "", // Try race type or sport classification
      startTime: data.startTime || data.scheduledStartTime || "", // Try multiple time fields
      horses: [] as EnhancedHorseData[],
      dataQuality: {
        hasValidPostPositions: true,
        duplicatePositions: [] as number[],
        missingData: [] as string[]
      }
    };

    // Track post positions to detect duplicates
    const postPositionMap = new Map<number, number>(); // position -> count
    const postPositions: number[] = [];

    log.debug("Processing horse starts with enhanced data extraction");
    log.debug(`Race type identified as: ${raceInfo.raceType}`);
    log.debug(`Start time identified as: ${raceInfo.startTime}`);

    // Process each horse start - get ALL data from main race endpoint
    for (let index = 0; index < (data.starts || []).length; index++) {
      const start = data.starts[index];

      try {
        const startNumber = start.number ?? start.postPosition ?? 0;
        const postPos = start.postPosition ?? startNumber;
        postPositions.push(postPos);
        postPositionMap.set(postPos, (postPositionMap.get(postPos) || 0) + 1);

        log.debug(`Processing horse "${start.horse.name}" (ID: ${start.horse.id}) - Post Position: ${postPos}`);
        log.debug(`  Horse distance: ${start.distance || data.distance}m vs Race distance: ${data.distance}m`);

        // Debug earnings data structure
        log.debug(`Earnings debug for ${start.horse.name}:`, {
          lifeStatistics: start.horse.statistics?.life,
          totalEarnings: start.horse.statistics?.life?.earnings,
          totalStarts: start.horse.statistics?.life?.starts,
          directEarningsPerStart: start.horse.statistics?.life?.earningsPerStart,
          hasDirectField: start.horse.statistics?.life?.earningsPerStart !== undefined
        });

        // ENHANCED: Debug shoes structure with detailed logging
        log.debug(`Shoes data for ${start.horse.name}:`, {
          shoes: start.horse.shoes,
          front: start.horse.shoes?.front,
          back: start.horse.shoes?.back,
          frontHasShoe: start.horse.shoes?.front?.hasShoe,
          backHasShoe: start.horse.shoes?.back?.hasShoe
        });

        // ENHANCED: Comprehensive sulky debugging for enhanced API
        log.debug(`Enhanced API - sulky debug for horse: ${start.horse.name}`);
        log.debug(`Enhanced API - Full start object keys:`, Object.keys(start || {}));
        log.debug(`Enhanced API - Full horse object:`, start.horse ? Object.keys(start.horse) : 'NO HORSE OBJECT');

        // Check ALL possible sulky data locations
        const sulkyDataSources = {
          startSulky: start.sulky,
          horseSulky: start.horse?.sulky,
          equipmentSulky: start.equipment?.sulky,
          driverSulky: start.driver?.sulky,
          startEquipment: start.equipment,
          horseEquipment: start.horse?.equipment,
          horseSulkyTypeCode: start.horse?.sulky?.type?.code,
          startSulkyTypeCode: start.sulky?.type?.code,
          equipmentSulkyTypeCode: start.equipment?.sulky?.type?.code
        };

        log.debug(`Enhanced API - ALL POSSIBLE sulky data sources:`, JSON.stringify(sulkyDataSources, null, 2));

        const extracted = extractHorseData(start, raceId, data.date || raceId.slice(0, 10));
        const enhancedHorse: EnhancedHorseData = {
          ...extracted,
          distance: start.distance || data.distance, // Individual horse distance (important for volte starts)
          startMethod: data.startMethod,
          homeTrack: extracted.homeTrack?.name || extracted.homeTrack || 'Unknown',
          driver: {
            ...extracted.driver,
            experience: start.driver?.statistics?.starts ?? extracted.driver.experience
          }
        };

        log.debug(`Enhanced API - Final extracted horse data:`, {
          horseId: enhancedHorse.horseId,
          name: enhancedHorse.name,
          shoesFront: enhancedHorse.shoes.front,
          shoesBack: enhancedHorse.shoes.back,
          sulkyType: enhancedHorse.sulky.type,
          earningsPerStart: enhancedHorse.statistics.earningsPerStart
        });

        raceInfo.horses.push(enhancedHorse);

      } catch (error) {
        log.error(`Error processing horse ${start.horse?.name || 'Unknown'} at index ${index}:`, error);
        raceInfo.dataQuality.missingData.push(`Horse at position ${start.postPosition}: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }

    // Validate post positions and detect duplicates
    log.debug("Post Position Analysis — positions found:", postPositions);

    const duplicatePositions: number[] = [];
    postPositionMap.forEach((count, position) => {
      if (count > 1) {
        duplicatePositions.push(position);
        log.warn(`Duplicate post position detected: Position ${position} appears ${count} times`);
      }
    });

    raceInfo.dataQuality.duplicatePositions = duplicatePositions;
    raceInfo.dataQuality.hasValidPostPositions = duplicatePositions.length === 0;

    if (duplicatePositions.length > 0) {
      log.error(`Race data quality issue: Found ${duplicatePositions.length} duplicate post positions`);
      raceInfo.dataQuality.hasValidPostPositions = false;
    } else {
      log.debug("All post positions are unique");
    }

    // Validate expected vs actual horse count
    const expectedHorses = Math.max(...postPositions);
    const actualHorses = raceInfo.horses.length;

    log.debug(`Expected horses (max post position): ${expectedHorses}`);
    log.debug(`Actual horses processed: ${actualHorses}`);

    if (expectedHorses !== actualHorses) {
      log.warn(`Horse count mismatch: Expected ${expectedHorses}, got ${actualHorses}`);
    }

    log.debug(`Enhanced race data processed: ${raceInfo.horses.length} horses`);
    log.debug(`  Race Type: ${raceInfo.raceType || 'Not specified'}`);
    log.debug(`  Start Time: ${raceInfo.startTime || 'Not specified'}`);
    log.debug(`  Data Quality: ${raceInfo.dataQuality.hasValidPostPositions ? 'GOOD' : 'ISSUES'}`);

    return raceInfo;

  } catch (error) {
    log.error("Error fetching enhanced race data:", error);
    throw error;
  }
};

// Remove fetchEnhancedStartData function - we only use main race endpoint for horse data
