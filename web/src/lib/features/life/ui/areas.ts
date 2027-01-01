import { AREA_IDS } from '../../../life/domain/areas';
import type { AreaId } from '../../../life/domain/types';

/** The life areas as choices of a `Select`, with the names of a language. */
export const areaItems = (names: Record<AreaId, string>): [AreaId, string][] => AREA_IDS.map((id) => [id, names[id]]);
