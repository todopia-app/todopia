import type { FlowerId } from "../../../../life/domain/types";

/** Each kind is a pumpkin of its own build with its own carved face: straight cuts of a knife, nobody smiles kindly.
    The face looks from 0,-30. */
export interface PumpkinKind {
  wide: number;
  tall: number;
  face: string;
}

export const PUMPKINS: Readonly<Record<FlowerId, PumpkinKind>> = {
  // The classic: slanted triangles, a saw for a mouth
  daisy: { wide: 1, tall: 1, face: "M-20 -44L-5 -35L-16 -31.500ZM20 -44L5 -35L16 -31.500ZM0 -32L3.200 -26.500H-3.200ZM-23 -24L-15 -20.500L-11.500 -24L-7 -18.500L-2 -21.500L3 -18L8 -21.500L11.500 -23.500L15 -20L23 -24.500L16 -11.500L10 -8.500L7 -13L2 -7.500L-4 -12.500L-9 -7.500L-15 -11Z" },
  // The one that screams
  tulip: { wide: 0.84, tall: 1.16, face: "M-15 -45Q-11 -50 -6 -44Q-5 -36 -10 -34Q-16 -37 -15 -45ZM15 -45Q11 -50 6 -44Q5 -36 10 -34Q16 -37 15 -45ZM-7 -26Q0 -32 7 -26Q10 -14 6 -7Q0 -3 -6 -7Q-10 -14 -7 -26Z" },
  // Narrow eyes, a mouth from ear to ear
  cosmos: { wide: 1.1, tall: 0.92, face: "M-23 -42L-5 -34L-8 -31.500Q-19 -32 -23 -42ZM23 -42L5 -34L8 -31.500Q19 -32 23 -42ZM-28 -30Q-16 -17 0 -16.500Q16 -17 28 -30Q24 -11 12 -8L9.500 -12.500L6 -7L1 -6.500L-1 -11.500L-4 -6.600L-10 -7.500L-12.500 -12.500L-15 -9.500Q-25 -14 -28 -30Z" },
  // Sewn up
  pansy: { wide: 1.02, tall: 1, face: "M-18 -43L-12 -39L-7 -43L-5 -38L-9 -35L-6 -30L-12 -32L-17 -29L-15.500 -35L-20 -38ZM18 -42Q12 -46 6 -39Q9 -31 15 -31Q20 -34 18 -42ZM-22 -21L22 -23L21 -19.500L15 -19.200L14 -13.500L11.500 -13.500L11.500 -19L4.500 -18.600L4 -12.500L1.500 -12.500L1.300 -18.400L-5.500 -18L-6 -12L-8.500 -12L-8.500 -18L-15 -17.600L-15.800 -12.500L-18 -12.700L-17.800 -17.500L-22 -17.300Z" },
  // The one that broods
  bell: { wide: 1.14, tall: 0.86, face: "M-22 -41L-4 -36Q-6 -29.500 -13 -30Q-20 -32 -22 -41ZM22 -41L4 -36Q6 -29.500 13 -30Q20 -32 22 -41ZM-2.500 -29L-1 -25H-4ZM2.500 -29L4 -25H1ZM-20 -9Q-16 -21 0 -21.500Q16 -21 20 -9L14 -13L11 -8.500L6 -14L2 -9L-2 -14L-7 -8.500L-11 -13.500L-15 -9.500Z" },
  // One eye has seen too much
  poppy: { wide: 1, tall: 1.06, face: "M-12 -46Q-4 -46 -4.500 -37Q-7 -30 -13 -31Q-20 -34 -19 -41Q-17 -46 -12 -46ZM21 -43L5 -38L9 -34.500L18 -36ZM-1 -30L3 -26L-2.500 -25ZM-21 -17Q-8 -21 6 -20Q18 -21 24 -30Q23 -14 13 -9L9 -14L5 -8Q-1 -6.500 -5 -8L-8 -13.500L-12 -9.500Q-19 -11 -21 -17Z" },
  // A skull
  spire: { wide: 0.9, tall: 1.16, face: "M-20 -41Q-14 -47 -5 -41Q-4 -33 -11 -31Q-19 -32 -20 -41ZM20 -41Q14 -47 5 -41Q4 -33 11 -31Q19 -32 20 -41ZM0 -32L4 -25L0 -26.500L-4 -25ZM-18 -20.500L-14 -21V-12.500L-17 -14.500ZM-11.500 -21.300L-7.500 -21.600V-9.500L-11.500 -11ZM-5 -21.700H-1.200V-8.500L-5 -9ZM1.200 -21.700H5V-9L1.200 -8.500ZM7.500 -21.600L11.500 -21.300V-11L7.500 -9.500ZM14 -21L18 -20.500L17 -14.500L14 -12.500Z" },
};
