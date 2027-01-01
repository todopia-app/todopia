import type { HourLook } from '../../art/day.svelte';

type Part =
  | 's1' | 's2' | 's3' | 'sun' | 'cloud'
  | 'isle' | 'isle2' | 'sea1' | 'sea2' | 'glint'
  | 'capeL' | 'cape' | 'capeD' | 'marble' | 'marbleD'
  | 'far' | 'mid' | 'near' | 'nearD' | 'grass'
  | 'stoneL' | 'stone' | 'stoneD'
  | 'barkL' | 'bark' | 'barkD'
  | 'mass' | 'shade' | 'leaf' | 'light' | 'silver';

/** The coast by the hour. The upper sky is always deep enough for the theme's cream words. */
export const LOOKS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.4, colours: { s1: '#474d5e', s2: '#a07877', s3: '#f7c4a2', sun: '#ffe0c0', cloud: '#e9b0a0', isle: '#b28f92', isle2: '#947d88', sea1: '#e2b3a0', sea2: '#6d7480', glint: '#ffe3cc', capeL: '#b59a8c', cape: '#8e8078', capeD: '#6c665f', marble: '#e2c4b2', marbleD: '#96817f', far: '#8d8270', mid: '#75705a', near: '#6f6248', nearD: '#4c4634', grass: '#8d8560', stoneL: '#a89788', stone: '#857868', stoneD: '#5f564a', barkL: '#b79c86', bark: '#71604f', barkD: '#3b332a', mass: '#39412f', shade: '#2f3729', leaf: '#5b6446', light: '#959370', silver: '#c9b9a0', ink: '#fdf7e4' } },
  { hour: 8, night: 0, colours: { s1: '#3c5853', s2: '#80a18f', s3: '#f4e6c2', sun: '#fff3d0', cloud: '#f3ead2', isle: '#a9bcb4', isle2: '#86a19f', sea1: '#cfd9c0', sea2: '#467a76', glint: '#fffbe6', capeL: '#dccda4', cape: '#aba57c', capeD: '#7f8061', marble: '#fbf0d6', marbleD: '#b3a58a', far: '#a8a673', mid: '#8b8c58', near: '#a98c56', nearD: '#786340', grass: '#b7a766', stoneL: '#e0d2ae', stone: '#b9a884', stoneD: '#86785c', barkL: '#d3bf9c', bark: '#8a775d', barkD: '#463a2c', mass: '#46533a', shade: '#39452f', leaf: '#6f7f55', light: '#a5af7f', silver: '#dfe2c6', ink: '#fffaea' } },
  { hour: 12.5, night: 0, colours: { s1: '#345b59', s2: '#74a496', s3: '#ebeecb', sun: '#fffbe6', cloud: '#fbf8ea', isle: '#a6c3b4', isle2: '#7fa79c', sea1: '#a0c8b6', sea2: '#2b6f70', glint: '#ffffff', capeL: '#ece0b8', cape: '#b9b385', capeD: '#878a66', marble: '#fffaea', marbleD: '#bdb79d', far: '#b2b27b', mid: '#939860', near: '#bd9c60', nearD: '#8a7046', grass: '#c9b970', stoneL: '#f0e5c4', stone: '#c8b893', stoneD: '#928466', barkL: '#dccbaa', bark: '#948268', barkD: '#4c4030', mass: '#485840', shade: '#3a4834', leaf: '#748659', light: '#adb989', silver: '#e8ecd6', ink: '#fffaea' } },
  { hour: 17, night: 0, colours: { s1: '#4d5747', s2: '#ad9762', s3: '#fcdc96', sun: '#fff0bd', cloud: '#fbdc9c', isle: '#c3ad7c', isle2: '#a29470', sea1: '#f3d08c', sea2: '#66796a', glint: '#fff4c8', capeL: '#efcd87', cape: '#b89f62', capeD: '#7f7450', marble: '#ffe9b4', marbleD: '#a58d62', far: '#b7a159', mid: '#968a4c', near: '#bb8d4a', nearD: '#7d5f37', grass: '#d3b25c', stoneL: '#f2d79c', stone: '#c3a470', stoneD: '#8a7250', barkL: '#ecc88c', bark: '#8f7350', barkD: '#443424', mass: '#4a5234', shade: '#3b422b', leaf: '#7c7f48', light: '#c2b56c', silver: '#f3e3ae', ink: '#fffaea' } },
  { hour: 19.2, night: 0.35, colours: { s1: '#4a4550', s2: '#ab6b50', s3: '#fbac66', sun: '#ffdc98', cloud: '#f09a6c', isle: '#b67a5e', isle2: '#8f6558', sea1: '#f0a065', sea2: '#5f565e', glint: '#ffdca0', capeL: '#c98a5a', cape: '#8a6748', capeD: '#5c4c3d', marble: '#f3b57e', marbleD: '#6d4f45', far: '#876c42', mid: '#6d5d3b', near: '#8b6138', nearD: '#573f2a', grass: '#a87c42', stoneL: '#c8946a', stone: '#8d6c50', stoneD: '#5d4a3a', barkL: '#dd9e68', bark: '#6c5140', barkD: '#2e241c', mass: '#373b28', shade: '#2b2e20', leaf: '#5b5a36', light: '#a4864c', silver: '#e0b27c', ink: '#fff6e2' } },
  { hour: 21, night: 0.85, colours: { s1: '#262f36', s2: '#4a4a5a', s3: '#a56f5c', sun: '#f7d8b0', cloud: '#6b5a62', isle: '#6a5a62', isle2: '#4f4a54', sea1: '#866660', sea2: '#2f3a48', glint: '#f0c8a0', capeL: '#5f5650', cape: '#484640', capeD: '#343630', marble: '#f0c890', marbleD: '#8a6448', far: '#45452f', mid: '#383b2a', near: '#463b2a', nearD: '#2e2a20', grass: '#5c5338', stoneL: '#6b6254', stone: '#4f4a40', stoneD: '#35332c', barkL: '#7b6a58', bark: '#443a30', barkD: '#1d1a16', mass: '#232a20', shade: '#1b2119', leaf: '#394029', light: '#5b6044', silver: '#8b8a70', ink: '#fbf5e0' } },
  { hour: 24, night: 1, colours: { s1: '#121b22', s2: '#203036', s3: '#44585c', sun: '#f7f0d8', cloud: '#2b3947', isle: '#334450', isle2: '#283743', sea1: '#3b5058', sea2: '#16262b', glint: '#a8c0bc', capeL: '#46524f', cape: '#333d3b', capeD: '#252d2c', marble: '#eec48a', marbleD: '#80603f', far: '#2f382e', mid: '#283027', near: '#322f26', nearD: '#211f1a', grass: '#454634', stoneL: '#57594f', stone: '#3f423b', stoneD: '#2a2c28', barkL: '#66645a', bark: '#38362f', barkD: '#161613', mass: '#1a221d', shade: '#141a17', leaf: '#2c3629', light: '#4a5545', silver: '#7b8776', ink: '#f8f3df' } }
];

export const HORIZON = 264;
const SUNSET = 20.1;
/** The sun comes up out of the sea and goes down into it, on the left of the temple. */
export function sunAt(time: number): { x: number; y: number } {
  const way = (time - 4.7) / (SUNSET - 4.7);
  const high = Math.sin(Math.PI * Math.min(1, Math.max(0, way)));
  return { x: 722 - way * 16 + high * 62, y: HORIZON + 4 - high * 196 + Math.max(0, way - 1) * 900 };
}
