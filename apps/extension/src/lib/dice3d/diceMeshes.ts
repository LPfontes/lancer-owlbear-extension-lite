/**
 * Adapted from https://github.com/owlbear-rodeo/dice (GPL-3.0).
 * Keeps only the sharp low-poly GLB meshes, face locator vectors,
 * and neutral albedo/normal atlas recolored to the closed gms_dark palette.
 */
import d4Url from '../../assets/dice3d/d4.glb?url'
import d6Url from '../../assets/dice3d/d6.glb?url'
import d8Url from '../../assets/dice3d/d8.glb?url'
import d10Url from '../../assets/dice3d/d10.glb?url'
import d12Url from '../../assets/dice3d/d12.glb?url'
import d20Url from '../../assets/dice3d/d20.glb?url'
import d100Url from '../../assets/dice3d/d100.glb?url'
import albedoUrl from '../../assets/dice3d/albedo.jpg?url'
import ormUrl from '../../assets/dice3d/orm.jpg?url'
import normalUrl from '../../assets/dice3d/normal.jpg?url'
import galaxyAlbedoUrl from '../../assets/dice3d/galaxy/albedo.jpg?url'
import galaxyOrmUrl from '../../assets/dice3d/galaxy/orm.jpg?url'
import galaxyNormalUrl from '../../assets/dice3d/galaxy/normal.jpg?url'
import previewD4Url from '../../assets/dice3d/previews/d4.png?url'
import previewD6Url from '../../assets/dice3d/previews/d6.png?url'
import previewD8Url from '../../assets/dice3d/previews/d8.png?url'
import previewD10Url from '../../assets/dice3d/previews/d10.png?url'
import previewD12Url from '../../assets/dice3d/previews/d12.png?url'
import previewD20Url from '../../assets/dice3d/previews/d20.png?url'
import previewD100Url from '../../assets/dice3d/previews/d100.png?url'

export type SupportedDieSides = 4 | 6 | 8 | 10 | 12 | 20 | 100
export type DieVisualRole = 'd20' | 'acc' | 'diff' | 'dmg' | 'heat' | 'check'
export type DiceThemeId = 'gms' | 'ha' | 'horus' | 'ipsn' | 'ssc'

export const DICE_THEME_ORDER: DiceThemeId[] = ['gms', 'ha', 'horus', 'ipsn', 'ssc']

export const DIE_PREVIEW_URLS: Record<SupportedDieSides, string> = {
  4: previewD4Url,
  6: previewD6Url,
  8: previewD8Url,
  10: previewD10Url,
  12: previewD12Url,
  20: previewD20Url,
  100: previewD100Url,
}

export const DICE_THEMES: Record<
  DiceThemeId,
  {
    label: string
    shortLabel: string
    useGalaxyBase: boolean
    d20: DieRolePalette
    dmg: DieRolePalette
  }
> = {
  gms: {
    label: 'GMS (General Massive Systems)',
    shortLabel: 'GMS',
    useGalaxyBase: false,
    d20: { body: '#b10012', numbers: '#ffffff' },
    dmg: { body: '#dd5562', numbers: '#000000' },
  },
  ha: {
    label: 'HA (Harrison Armory)',
    shortLabel: 'HA',
    useGalaxyBase: false,
    d20: { body: '#771675', numbers: '#ffffff' },
    dmg: { body: '#cf4bdb', numbers: '#fcabffff' },
  },
  horus: {
    label: 'HORUS',
    shortLabel: 'HORUS',
    useGalaxyBase: false,
    d20: { body: '#126127', numbers: '#00d900' },
    dmg: { body: '#00d900', numbers: '#000000' },
  },
  ipsn: {
    label: 'IPS-N (Interplanetary Shipping-Northstar)',
    shortLabel: 'IPS-N',
    useGalaxyBase: false,
    d20: { body: '#1952A2', numbers: '#ffffff' },
    dmg: { body: '#1952A2', numbers: '#ffffffff' },
  },
  ssc: {
    label: 'SSC (Smith-Shimano Corpro)',
    shortLabel: 'SSC',
    useGalaxyBase: false,
    d20: { body: '#e29f0eff', numbers: '#000000' },
    dmg: { body: '#d1920a', numbers: '#ffffff' },
  },
}

export interface DieRolePalette {
  body: string
  numbers: string
}

/** Closed gms_dark palette pairs per LANCER roll role */
export const DIE_ROLE_PALETTES: Record<DieVisualRole, DieRolePalette> = {
  d20: { body: '#ffffff', numbers: '#ffffff' },
  acc: { body: '#33df6fff', numbers: '#000000' },
  diff: { body: '#e84855', numbers: '#000000' },
  dmg: { body: '#aa1625ff', numbers: '#000000' },
  heat: { body: '#f3752cff', numbers: '#000000' },
  check: { body: '#c9cba3', numbers: '#000000' },
}

export interface DieMeshSpec {
  url: string
  nodeName: string
  meshRotation: [number, number, number]
  locators: Record<number, [number, number, number]>
}

export const DICE_ATLAS_URLS = {
  iron: {
    albedo: albedoUrl,
    orm: ormUrl,
    normal: normalUrl,
  },
  galaxy: {
    albedo: galaxyAlbedoUrl,
    orm: galaxyOrmUrl,
    normal: galaxyNormalUrl,
  },
}

export const DIE_MESH_SPECS: Record<SupportedDieSides, DieMeshSpec> = {
  4: {
    url: d4Url,
    nodeName: 'd4',
    meshRotation: [0, 0, 0],
    locators: {
      1: [0, -0.61, -1.27],
      2: [-1.1, -0.61, 0.63],
      3: [1.1, -0.61, 0.63],
      4: [0, 1.18, 0],
    },
  },
  6: {
    url: d6Url,
    nodeName: 'd6',
    meshRotation: [0, 0, 0],
    locators: {
      1: [0, -0.77, 0],
      2: [-0.77, 0, 0],
      3: [0, 0, 0.77],
      4: [0, 0, -0.77],
      5: [0.77, 0, 0],
      6: [0, 0.77, 0],
    },
  },
  8: {
    url: d8Url,
    nodeName: 'd8',
    meshRotation: [0, 0, 0],
    locators: {
      1: [0.42, 0.52, 0.43],
      2: [-0.47, -0.46, -0.45],
      3: [0.45, -0.46, -0.47],
      4: [-0.43, 0.52, 0.42],
      5: [-0.42, 0.52, -0.43],
      6: [0.47, -0.46, 0.45],
      7: [-0.45, -0.46, 0.47],
      8: [0.43, 0.52, -0.42],
    },
  },
  10: {
    url: d10Url,
    nodeName: 'd10',
    meshRotation: [0, 0, 0],
    locators: {
      10: [0.4, 0.42, -0.56],
      0: [0.4, 0.42, -0.56],
      1: [-0.7, -0.37, -0.22],
      2: [0.01, 0.42, 0.69],
      3: [0.69, -0.37, -0.23],
      4: [-0.41, 0.42, -0.55],
      5: [0.44, -0.37, 0.59],
      6: [-0.65, 0.42, 0.22],
      7: [-0.01, -0.37, -0.73],
      8: [0.66, 0.42, 0.21],
      9: [-0.42, -0.37, 0.6],
    },
  },
  100: {
    url: d100Url,
    nodeName: 'd100',
    meshRotation: [0, 0, 0],
    locators: {
      0: [0.4, 0.42, -0.56],
      10: [-0.7, -0.37, -0.22],
      20: [0.01, 0.42, 0.69],
      30: [0.69, -0.37, -0.23],
      40: [-0.41, 0.42, -0.55],
      50: [0.44, -0.37, 0.59],
      60: [-0.65, 0.42, 0.22],
      70: [-0.01, -0.37, -0.73],
      80: [0.66, 0.42, 0.21],
      90: [-0.42, -0.37, 0.6],
    },
  },
  12: {
    url: d12Url,
    nodeName: 'd12',
    meshRotation: [0, 0, 0],
    locators: {
      1: [0, -0.93, 0],
      2: [-0.25, -0.41, -0.8],
      3: [-0.67, 0.44, 0.5],
      4: [-0.84, -0.41, -0.01],
      5: [0.67, -0.41, 0.5],
      6: [-0.27, -0.41, 0.79],
      7: [0.25, 0.44, -0.8],
      8: [-0.68, 0.44, -0.48],
      9: [0.84, 0.44, -0.01],
      10: [0.68, -0.41, -0.48],
      11: [0.27, 0.44, 0.79],
      12: [0, 0.96, 0],
    },
  },
  20: {
    url: d20Url,
    nodeName: 'd20',
    meshRotation: [0, 0, -1.38],
    locators: {
      1: [1.08, -0.21, 0],
      2: [-0.87, -0.2, 0.64],
      3: [0.57, 0.86, -0.39],
      4: [-0.56, -0.86, -0.39],
      5: [0.22, -0.88, 0.62],
      6: [-0.34, 0.23, -1.02],
      7: [0.88, 0.2, 0.64],
      8: [-0.66, 0.88, 0],
      9: [0.35, -0.24, -1.02],
      10: [-0.21, 0.88, 0.62],
      11: [0.21, -0.9, -0.6],
      12: [-0.35, 0.19, 1.02],
      13: [0.67, -0.88, 0],
      14: [-0.87, -0.21, -0.64],
      15: [0.36, -0.19, 1.02],
      16: [-0.2, 0.9, -0.6],
      17: [0.53, 0.89, 0.38],
      18: [-0.52, -0.89, 0.38],
      19: [0.88, 0.21, -0.64],
      20: [-1.07, 0.21, 0],
    },
  },
}

export function normalizeDieSides(raw: number): SupportedDieSides {
  if (raw === 4 || raw === 8 || raw === 10 || raw === 12 || raw === 20 || raw === 100) {
    return raw
  }
  return 6
}
