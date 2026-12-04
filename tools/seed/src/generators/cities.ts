/** Generator: cities + one shared bus terminus (station) per city. */
import {
  Collections,
  UniqueKeyKind,
  GLOBAL_SCOPE,
  encodeGeohash,
  type CityDoc,
  type StationDoc,
} from '@bus-it/shared';
import { GeoPt, audited, putTop, type SeedContext } from '../support.js';
import { putUniqueKey } from './unique-keys.js';

interface CitySpec {
  id: string;
  name: string;
  province: string;
  lat: number;
  lng: number;
  popular: boolean;
  station: { code: string; name: string; address: string; lat: number; lng: number };
}

/**
 * Coordinates are APPROXIMATE (city centres / typical terminus areas, roughly within 1-2 km)
 * and station names are generic. Verify on the ground before any real-world use.
 */
export const CITY_SPECS: readonly CitySpec[] = [
  {
    id: 'lusaka',
    name: 'Lusaka',
    province: 'Lusaka',
    lat: -15.4167,
    lng: 28.2833,
    popular: true,
    station: {
      code: 'LSK-IBT',
      name: 'Lusaka Intercity Bus Terminus',
      address: 'Dedan Kimathi Road, Lusaka',
      lat: -15.4297,
      lng: 28.2865,
    },
  },
  {
    id: 'ndola',
    name: 'Ndola',
    province: 'Copperbelt',
    lat: -12.9587,
    lng: 28.6366,
    popular: true,
    station: {
      code: 'NDL-BS',
      name: 'Ndola Main Bus Station',
      address: 'Ndola city centre',
      lat: -12.9715,
      lng: 28.633,
    },
  },
  {
    id: 'kitwe',
    name: 'Kitwe',
    province: 'Copperbelt',
    lat: -12.8024,
    lng: 28.2132,
    popular: true,
    station: {
      code: 'KTW-BS',
      name: 'Kitwe Bus Station',
      address: 'Kitwe city centre',
      lat: -12.812,
      lng: 28.206,
    },
  },
  {
    id: 'livingstone',
    name: 'Livingstone',
    province: 'Southern',
    lat: -17.8419,
    lng: 25.8544,
    popular: true,
    station: {
      code: 'LVG-BS',
      name: 'Livingstone Bus Station',
      address: 'Livingstone town centre',
      lat: -17.8505,
      lng: 25.862,
    },
  },
  {
    id: 'chipata',
    name: 'Chipata',
    province: 'Eastern',
    lat: -13.6333,
    lng: 32.65,
    popular: false,
    station: {
      code: 'CHP-BS',
      name: 'Chipata Bus Station',
      address: 'Chipata town centre',
      lat: -13.6395,
      lng: 32.6455,
    },
  },
  {
    id: 'solwezi',
    name: 'Solwezi',
    province: 'North-Western',
    lat: -12.1833,
    lng: 26.4,
    popular: false,
    station: {
      code: 'SLZ-BS',
      name: 'Solwezi Bus Station',
      address: 'Solwezi town centre',
      lat: -12.179,
      lng: 26.394,
    },
  },
  {
    id: 'kabwe',
    name: 'Kabwe',
    province: 'Central',
    lat: -14.4469,
    lng: 28.4464,
    popular: false,
    station: {
      code: 'KBW-BS',
      name: 'Kabwe Bus Station',
      address: 'Kabwe town centre',
      lat: -14.45,
      lng: 28.448,
    },
  },
  {
    id: 'chingola',
    name: 'Chingola',
    province: 'Copperbelt',
    lat: -12.529,
    lng: 27.8493,
    popular: false,
    station: {
      code: 'CHG-BS',
      name: 'Chingola Bus Station',
      address: 'Chingola town centre',
      lat: -12.533,
      lng: 27.853,
    },
  },
  {
    id: 'kasama',
    name: 'Kasama',
    province: 'Northern',
    lat: -10.2129,
    lng: 31.1809,
    popular: false,
    station: {
      code: 'KSM-BS',
      name: 'Kasama Bus Station',
      address: 'Kasama town centre',
      lat: -10.216,
      lng: 31.184,
    },
  },
  {
    id: 'mongu',
    name: 'Mongu',
    province: 'Western',
    lat: -15.2486,
    lng: 23.1274,
    popular: false,
    station: {
      code: 'MNG-BS',
      name: 'Mongu Bus Station',
      address: 'Mongu town centre',
      lat: -15.253,
      lng: 23.128,
    },
  },
];

export const stationIdFor = (cityId: string): string => `stn-${cityId}`;

export function generateCities(ctx: SeedContext): void {
  for (const c of CITY_SPECS) {
    const city: CityDoc = {
      id: c.id,
      name: c.name,
      province: c.province,
      countryCode: 'ZM',
      location: new GeoPt(c.lat, c.lng),
      geohash: encodeGeohash({ lat: c.lat, lng: c.lng }),
      isPopular: c.popular,
      status: 'ACTIVE',
      ...audited(),
    };
    putTop(ctx, Collections.CITIES, c.id, city);

    const stationId = stationIdFor(c.id);
    const station: StationDoc = {
      id: stationId,
      code: c.station.code,
      name: c.station.name,
      cityId: c.id,
      operatorId: null,
      address: c.station.address,
      location: new GeoPt(c.station.lat, c.station.lng),
      geohash: encodeGeohash({ lat: c.station.lat, lng: c.station.lng }),
      isBoardingPoint: true,
      isParcelCounter: true,
      status: 'ACTIVE',
      ...audited(),
    };
    putTop(ctx, Collections.STATIONS, stationId, station);
    putUniqueKey(
      ctx,
      UniqueKeyKind.STATION_CODE,
      GLOBAL_SCOPE,
      station.code,
      Collections.STATIONS,
      stationId,
      null,
    );
  }
}
