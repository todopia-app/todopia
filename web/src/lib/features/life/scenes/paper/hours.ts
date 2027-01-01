import { clamp } from '../../../../life/domain/misc';
import type { HourLook } from '../../art/day.svelte';

type Part =
  /** The sheet, the pen, the pencil, and sap green for the plants. */
  | 'paper' | 'line' | 'pencil' | 'sap'
  /** Washes: sky from top to horizon, far hills, the hill and the fields, water, walls, roofs, trees, clouds. */
  | 's1' | 's2' | 's3' | 'm1' | 'm2' | 'hill' | 'field' | 'water' | 'wall' | 'roof' | 'tree' | 'cloud';

const INK = '#2b231b';
const GOUACHE = '#fbf3e2';

/** One view painted nine times: rose at dawn, ochre at noon, indigo at night. */
export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.25, colours: { paper: '#f8ecdf', line: '#3d3036', pencil: '#736866', sap: '#8c9b77', s1: '#c3aecb', s2: '#efb4ae', s3: '#fad6b0', m1: '#bba8c6', m2: '#a393b6', hill: '#cbbf9c', field: '#dcc9a0', water: '#dfb5bd', wall: '#f5d5c2', roof: '#c77465', tree: '#7f8d78', cloud: '#fbe6dc', ink: INK } },
  { hour: 8, night: 0, colours: { paper: '#fcf5e8', line: '#3b3027', pencil: '#756b5b', sap: '#8fae6b', s1: '#a5cbd8', s2: '#d2e4dc', s3: '#f9ecc8', m1: '#a8c0cc', m2: '#8daab6', hill: '#bfcd92', field: '#dcd694', water: '#a0cad4', wall: '#f8e2bd', roof: '#d17a58', tree: '#6d936f', cloud: '#fdf8ec', ink: INK } },
  { hour: 12, night: 0, colours: { paper: '#fcf6e7', line: '#382d24', pencil: '#756b5b', sap: '#86a85c', s1: '#8dbdd1', s2: '#c4ddd9', s3: '#f6e6b8', m1: '#9cb8c6', m2: '#82a3ab', hill: '#c9c67e', field: '#e8c96f', water: '#8ac0cd', wall: '#fae0a6', roof: '#cb6844', tree: '#5c8a60', cloud: '#fdf8ea', ink: INK } },
  { hour: 16.5, night: 0, colours: { paper: '#fbf0d9', line: '#3c2c20', pencil: '#776a54', sap: '#94a052', s1: '#9cc3c6', s2: '#f3d49a', s3: '#fbdc96', m1: '#c2aaa4', m2: '#a99089', hill: '#d6b463', field: '#eab852', water: '#d2c497', wall: '#fbd084', roof: '#c25836', tree: '#738354', cloud: '#fdeecb', ink: INK } },
  { hour: 18.8, night: 0.35, colours: { paper: '#f5e5d6', line: '#35262b', pencil: '#75665f', sap: '#87905f', s1: '#a48db4', s2: '#e39c92', s3: '#f8bd80', m1: '#9a81a4', m2: '#826e92', hill: '#b0936f', field: '#c39e66', water: '#c390a0', wall: '#efb98f', roof: '#a55146', tree: '#626b5c', cloud: '#f7c9b6', ink: INK } },
  { hour: 19.3, night: 0.47, colours: { paper: '#f3e4d4', line: '#30232b', pencil: '#746760', sap: '#859061', s1: '#8f7dab', s2: '#cb8c97', s3: '#e5a489', m1: '#8a78a0', m2: '#74668e', hill: '#9b8872', field: '#ad926a', water: '#ab86a0', wall: '#d8ad95', roof: '#944e4e', tree: '#58625b', cloud: '#d8b5b2', ink: INK } },
  { hour: 19.7, night: 0.65, colours: { paper: '#f1e3d2', line: '#281f2c', pencil: '#746861', sap: '#828f64', s1: '#4b4d86', s2: '#6b6096', s3: '#b97f97', m1: '#746b99', m2: '#605a87', hill: '#7d7877', field: '#8e806e', water: '#8a79a1', wall: '#b79d9e', roof: '#7b4b5a', tree: '#49565a', cloud: '#ac98ae', ink: GOUACHE } },
  { hour: 20.5, night: 0.85, colours: { paper: '#eee1cf', line: '#1f1b2c', pencil: '#736962', sap: '#7f8f68', s1: '#39427a', s2: '#5c5f98', s3: '#ab82a0', m1: '#5b5d92', m2: '#494d80', hill: '#5b667c', field: '#6a6c74', water: '#6469a2', wall: '#918aa8', roof: '#5f4767', tree: '#394858', cloud: '#7a78a8', ink: GOUACHE } },
  { hour: 24, night: 1, colours: { paper: '#e6d9c6', line: '#17152a', pencil: '#6f665f', sap: '#788964', s1: '#262f61', s2: '#3b457e', s3: '#646ca3', m1: '#434b82', m2: '#353d70', hill: '#465370', field: '#535a6c', water: '#48528d', wall: '#74749c', roof: '#483c60', tree: '#29364b', cloud: '#545b90', ink: GOUACHE } }
];

/** The words change from ink to white gouache at once: halfway between the two they would drown in the wash. */
export const wordsAt = (hour: number): string => (hour < 19.48 ? INK : GOUACHE);
/** 0 to 1: how far clouds may darken the sheet. Not before the words are white. */
export const duskAt = (hour: number): number => clamp((hour - 19.48) * 8, 0, 1);
