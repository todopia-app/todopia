import { t } from "../../core/i18n";
import type { LifeArea } from "../../life/pages";

// The life areas on a goal (ADR 0100): the names of the life pages (`life/words`), as the side menu says them.

const NAMES: Record<LifeArea, string> = {
  body: t("Body"),
  mind: t("Mind"),
  work: t("Craft"),
  money: t("Money"),
  home: t("Home"),
  social: t("People"),
  growth: t("Play"),
};

export const areaName = (area: LifeArea): string => NAMES[area];
