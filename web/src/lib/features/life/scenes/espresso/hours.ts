import { clamp } from '../../../../life/domain/misc';
import type { HourLook } from '../../art/day.svelte';

/** The seat at the window through a day: rain at dawn, sun on the wet street, a grey noon, low gold, and rain again with the lamps. */
type Part =
  /** Behind the glass: the sky from the top to the end of the street, the houses from far to near, the wet road. */
  | 's1' | 's2' | 's3' | 'b1' | 'b2' | 'b3' | 'road'
  /** The sun's or the street's own light, where the houses open. */
  | 'glow'
  /** Inside: the wall in shadow, the bar at the glass and in front. */
  | 'wall' | 'wood' | 'front';

const CREAM = '#fbeedb';

export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.8, colours: { s1: '#1f2b46', s2: '#3d4b6b', s3: '#97879a', b1: '#4a5674', b2: '#2c3652', b3: '#1a2136', road: '#38435f', glow: '#e3a58c', wall: '#1d120d', wood: '#7a4a2c', front: '#3a2013', ink: CREAM } },
  { hour: 7.8, night: 0.2, colours: { s1: '#354c64', s2: '#526679', s3: '#f3d6ac', b1: '#8c96a0', b2: '#55626f', b3: '#333c48', road: '#6f7a86', glow: '#ffe3b0', wall: '#2b1a12', wood: '#a2673e', front: '#54301c', ink: CREAM } },
  { hour: 12, night: 0, colours: { s1: '#3d5468', s2: '#506779', s3: '#d6dfdf', b1: '#8597a4', b2: '#4d606f', b3: '#2b3b4a', road: '#70899a', glow: '#eaf0ec', wall: '#2f1e15', wood: '#a0683f', front: '#58331f', ink: CREAM } },
  { hour: 16.5, night: 0.04, colours: { s1: '#41435e', s2: '#6b5058', s3: '#ffcf86', b1: '#b98a6c', b2: '#6f5351', b3: '#3d3138', road: '#94705c', glow: '#ffd68c', wall: '#341e13', wood: '#b87041', front: '#5f351d', ink: CREAM } },
  { hour: 18.6, night: 0.5, colours: { s1: '#2c2f55', s2: '#5c4163', s3: '#f58f5c', b1: '#80566b', b2: '#48375a', b3: '#231f39', road: '#5d4663', glow: '#ff9e60', wall: '#28160f', wood: '#93552f', front: '#472616', ink: CREAM } },
  { hour: 20, night: 0.85, colours: { s1: '#121d3e', s2: '#263762', s3: '#5c6a9a', b1: '#34436e', b2: '#1d294c', b3: '#101730', road: '#26345c', glow: '#8d9acb', wall: '#1e110b', wood: '#7f4a2a', front: '#3b2013', ink: CREAM } },
  { hour: 24, night: 1, colours: { s1: '#0b1229', s2: '#172444', s3: '#33446f', b1: '#222f52', b2: '#131d38', b3: '#0a1022', road: '#182443', glow: '#5a6c9e', wall: '#170d08', wood: '#6d3f24', front: '#311a0f', ink: CREAM } }
];

const between = (hour: number, from: number, to: number) => clamp((hour - from) / (to - from), 0, 1);

/** 0 to 1: how low and strong the sun stands at the end of the street. */
export const sunAt = (hour: number): number => Math.max(between(hour, 6, 7.6) * (1 - between(hour, 9, 10.6)) * 0.8, between(hour, 14.6, 16.6) * (1 - between(hour, 18.2, 19.4)));
/** 0 to 1: the lights of the city. */
export const cityAt = (hour: number): number => Math.max(1 - between(hour, 5.6, 7.6) * 0.6, 0.42 + between(hour, 16.8, 19.4) * 0.58);
