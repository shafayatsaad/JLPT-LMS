"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import Link from "next/link";
import { useLocale } from "@/components/i18n/locale-provider";
import { proposedAccessRows, proposedPlans } from "@/lib/access-catalog";
import type { JlptLevel } from "@/lib/jlpt-format";

const selectableLevels: JlptLevel[] = ["N5", "N4", "N3", "N2", "N1"];

export function PricingPlanCards({
  demoMode = false,
  nextPath = "/exams",
  initialLevel = "N5",
}: {
  demoMode?: boolean;
  nextPath?: string;
  initialLevel?: JlptLevel;
}) {
  const { language, t } = useLocale();
  const numberLocale = language === "bn" ? "bn-BD" : "en";
  const [selectedLevel, setSelectedLevel] = useState<JlptLevel>(initialLevel);

  return (
    <div className="plan-preview-wrapper">
      <div className="plan-level-picker" role="group" aria-label={t("payment.targetLevel")}>
        <p className="plan-level-picker__label">
          <strong>{t("pricing.chooseOneLevel")}</strong>{" "}
          <span>{t("pricing.chooseOneLevelHint", { level: selectedLevel })}</span>
        </p>
        <div className="plan-level-picker__buttons">
          {selectableLevels.map((lvl) => (
            <button
              key={lvl}
              type="button"
              className={`review-section-filter${selectedLevel === lvl ? " is-active" : ""}`}
              aria-pressed={selectedLevel === lvl}
              onClick={() => setSelectedLevel(lvl)}
            >
              JLPT {lvl}
            </button>
          ))}
        </div>
      </div>

      <div className="plan-preview-grid">
        {proposedPlans.map((plan, index) => (
          <div className={`paper-panel plan-preview-card${index === 1 ? " plan-preview-card--featured" : ""}`} key={plan.code}>
            <span className="product-small-label">{t("pricing.days", { count: new Intl.NumberFormat(numberLocale).format(plan.durationDays) })} · JLPT {selectedLevel}</span>
            <h3>{t(plan.nameKey)}</h3>
            {demoMode ? (
              <>
                <p className="plan-preview-price">{t("pricing.demoPrice", { amount: `BDT ${new Intl.NumberFormat(numberLocale).format([10, 25, 50][index])}` })}</p>
                <p>{t("pricing.singleLevelDemoHint", { level: selectedLevel })}</p>
                <Link className="btn btn--secondary" href={`/upgrade/bkash?level=${selectedLevel}&next=${encodeURIComponent(nextPath)}`}>{t("pricing.demoCheckoutLevel", { level: selectedLevel })}</Link>
              </>
            ) : (
              <>
                <p className="plan-preview-price">{t("pricing.pricePending")}</p>
                <p>{t("pricing.priceApproval")}</p>
                <button className="btn btn--secondary" type="button" disabled aria-disabled="true">{t("pricing.purchasesClosed")}</button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PricingAccessMatrix() {
  const { t } = useLocale();
  return (
    <div className="table-scroll">
      <table className="access-matrix">
        <thead><tr><th>{t("pricing.feature")}</th><th>{t("pricing.free")}</th><th>{t("pricing.premium")}</th></tr></thead>
        <tbody>
          {proposedAccessRows.map((row) => (
            <tr key={row.featureKey}>
              <th scope="row">{t(row.featureKey)}</th>
              <td>{t(row.freeKey)}</td>
              <td><Check size={15} aria-hidden="true" />{t(row.premiumKey)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
