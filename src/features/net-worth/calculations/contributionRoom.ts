import {
  REGISTERED_ACCOUNT_TYPES,
  type ContributionRoomConfig,
  type InvestmentTransaction,
  type RegisteredAccountType,
} from '../../../core/types/vault';

export const FHSA_MAX_CARRY_FORWARD = 8000;
export const FHSA_LIFETIME_LIMIT = 40000;

export interface YearlyRoomBreakdown {
  year: number;
  accountType: RegisteredAccountType;
  /** Carry-forward entering this year after CRA cap rules (FHSA capped at $8,000; TFSA/RRSP uncapped) */
  carryIn: number;
  /** Unused FHSA room from prior year forfeited due to the $8,000 max carry-forward cap */
  expiredCarryForward: number;
  /** New room added by the user for this year */
  newRoomAdded: number;
  /** Whether the user explicitly configured a number for this year */
  isYearConfigured: boolean;
  /** TFSA withdrawals from prior calendar year restored on Jan 1 of this year (always 0 for FHSA/RRSP) */
  withdrawalsRestored: number;
  /** Reduction applied when FHSA hits the $40,000 lifetime contribution limit */
  lifetimeCapReducedBy: number;
  /** Total available contribution room for this year */
  totalAvailableRoom: number;
  /** Contributions applied to this year (calendar year for TFSA/FHSA; taxYear for RRSP) */
  contributionsUsed: number;
  contributionCount: number;
  /** Withdrawals made in this calendar year */
  withdrawalsThisYear: number;
  /** TFSA withdrawals made this year that will restore on Jan 1 of year + 1 */
  pendingNextYearRestoral: number;
  /** Remaining allocation room at end of this year (negative = over-contributed) */
  remainingRoom: number;
  /** Cumulative lifetime contributions through end of this year */
  lifetimeContributions: number;
  isOverContributed: boolean;
  note?: string;
}

export interface CurrentContributionRoomStatus {
  asOfYear: number;
  accountType: RegisteredAccountType;
  label: string;
  /** Whether at least one year's room addition has been configured for this account type */
  hasConfiguredRoom: boolean;
  carryIn: number;
  expiredCarryForward: number;
  newRoomAddedThisYear: number;
  withdrawalsRestoredThisYear: number;
  totalAvailableRoom: number | null;
  usedThisYear: number;
  contributionCountThisYear: number;
  withdrawalsThisYear: number;
  /** TFSA withdrawals this year scheduled to restore on Jan 1 of asOfYear + 1 */
  pendingNextYearRestoral: number;
  remainingRoom: number | null;
  percentUsed: number | null;
  isOverContributed: boolean;
  lifetimeContributions: number;
  lifetimeLimit: number | null;
  lifetimeRemaining: number | null;
  note?: string;
  /** Chronological year-by-year breakdown (ascending by year) */
  history: YearlyRoomBreakdown[];
}

export interface ContributionRoomSummary {
  asOfYear: number;
  years: number[];
  byType: CurrentContributionRoomStatus[];
}

function getCalendarYear(isoDate: string): number {
  const yr = Number(isoDate.slice(0, 4));
  return Number.isInteger(yr) && yr >= 2000 && yr <= 2100 ? yr : new Date().getFullYear();
}

/**
 * Computes CRA-compliant multi-year contribution room aggregation for TFSA, FHSA, and RRSP:
 * - TFSA: indefinite carry-forward of unused room; withdrawals restore on Jan 1 of the following calendar year.
 * - FHSA: max $8,000 unused carry-forward per year; $40,000 lifetime contribution cap; withdrawals never restore room.
 * - RRSP: indefinite carry-forward of unused room; contributions matched by taxYear (first-60-days rule); withdrawals never restore room.
 */
export function computeContributionRoomSummary(params: {
  transactions: InvestmentTransaction[];
  roomConfigs: ContributionRoomConfig[];
  asOfYear?: number;
}): ContributionRoomSummary {
  const { transactions, roomConfigs } = params;
  const asOfYear = params.asOfYear ?? new Date().getFullYear();

  const configByYear = new Map<number, ContributionRoomConfig>();
  const observedYears = new Set<number>([asOfYear]);

  for (const cfg of roomConfigs) {
    if (Number.isInteger(cfg.year) && cfg.year >= 2000 && cfg.year <= 2100) {
      configByYear.set(cfg.year, cfg);
      observedYears.add(cfg.year);
    }
  }

  for (const tx of transactions) {
    const calYear = getCalendarYear(tx.date);
    observedYears.add(calYear);
    if (tx.accountType === 'rrsp' && tx.taxYear >= 2000 && tx.taxYear <= 2100) {
      observedYears.add(tx.taxYear);
    }
  }

  const allObserved = Array.from(observedYears);
  const minYear = Math.min(...allObserved);
  const maxYear = Math.max(...allObserved);

  const years: number[] = [];
  for (let y = minYear; y <= maxYear; y += 1) {
    years.push(y);
  }

  const byType: CurrentContributionRoomStatus[] = REGISTERED_ACCOUNT_TYPES.map(
    ({ value: accountType, label }) => {
      const hasConfiguredRoom = roomConfigs.some((cfg) => {
        const val = cfg[accountType];
        return typeof val === 'number' && Number.isFinite(val);
      });

      const typeTxs = transactions.filter((tx) => tx.accountType === accountType);
      const history: YearlyRoomBreakdown[] = [];

      let prevRemaining = 0;
      let priorYearWithdrawals = 0;
      let cumulativeContributions = 0;

      for (const year of years) {
        const cfg = configByYear.get(year);
        const rawNew = cfg?.[accountType];
        const isYearConfigured = typeof rawNew === 'number' && Number.isFinite(rawNew);
        const newRoomAdded = isYearConfigured ? round2(rawNew as number) : 0;

        let contributionsUsed = 0;
        let contributionCount = 0;
        let withdrawalsThisYear = 0;

        for (const tx of typeTxs) {
          const calYear = getCalendarYear(tx.date);
          if (tx.type === 'contribution') {
            const effectiveYear = accountType === 'rrsp' ? tx.taxYear : calYear;
            if (effectiveYear === year) {
              contributionsUsed += tx.amount;
              contributionCount += 1;
            }
          } else if (tx.type === 'withdrawal') {
            if (calYear === year) {
              withdrawalsThisYear += tx.amount;
            }
          }
        }

        contributionsUsed = round2(contributionsUsed);
        withdrawalsThisYear = round2(withdrawalsThisYear);

        let carryIn = 0;
        let expiredCarryForward = 0;
        let withdrawalsRestored = 0;
        let lifetimeCapReducedBy = 0;
        let totalAvailableRoom = 0;

        if (accountType === 'tfsa') {
          carryIn = round2(prevRemaining);
          withdrawalsRestored = round2(priorYearWithdrawals);
          totalAvailableRoom = round2(carryIn + newRoomAdded + withdrawalsRestored);
        } else if (accountType === 'fhsa') {
          if (prevRemaining < 0) {
            carryIn = round2(prevRemaining);
          } else {
            carryIn = round2(Math.min(FHSA_MAX_CARRY_FORWARD, prevRemaining));
            if (prevRemaining > FHSA_MAX_CARRY_FORWARD) {
              expiredCarryForward = round2(prevRemaining - FHSA_MAX_CARRY_FORWARD);
            }
          }
          const uncappedAvailable = round2(carryIn + newRoomAdded);
          const remainingLifetimeBeforeYear = round2(
            Math.max(0, FHSA_LIFETIME_LIMIT - cumulativeContributions),
          );
          if (uncappedAvailable > remainingLifetimeBeforeYear) {
            totalAvailableRoom = remainingLifetimeBeforeYear;
            lifetimeCapReducedBy = round2(uncappedAvailable - remainingLifetimeBeforeYear);
          } else {
            totalAvailableRoom = uncappedAvailable;
          }
        } else {
          // RRSP
          carryIn = round2(prevRemaining);
          totalAvailableRoom = round2(carryIn + newRoomAdded);
        }

        const remainingRoom = round2(totalAvailableRoom - contributionsUsed);
        const lifetimeContributions = round2(cumulativeContributions + contributionsUsed);
        const isOverContributed =
          hasConfiguredRoom &&
          (remainingRoom < -0.005 ||
            (accountType === 'fhsa' && lifetimeContributions > FHSA_LIFETIME_LIMIT + 0.005));

        const pendingNextYearRestoral = accountType === 'tfsa' ? withdrawalsThisYear : 0;

        history.push({
          year,
          accountType,
          carryIn,
          expiredCarryForward,
          newRoomAdded,
          isYearConfigured,
          withdrawalsRestored,
          lifetimeCapReducedBy,
          totalAvailableRoom,
          contributionsUsed,
          contributionCount,
          withdrawalsThisYear,
          pendingNextYearRestoral,
          remainingRoom,
          lifetimeContributions,
          isOverContributed,
          note: cfg?.notes?.[accountType],
        });

        prevRemaining = remainingRoom;
        priorYearWithdrawals = withdrawalsThisYear;
        cumulativeContributions = lifetimeContributions;
      }

      const currentRow =
        history.find((h) => h.year === asOfYear) ?? history[history.length - 1];

      const totalAvailable = hasConfiguredRoom ? currentRow.totalAvailableRoom : null;
      const remaining = hasConfiguredRoom ? currentRow.remainingRoom : null;

      let percentUsed: number | null = null;
      if (hasConfiguredRoom && totalAvailable !== null) {
        if (totalAvailable > 0.005) {
          percentUsed = (currentRow.contributionsUsed / totalAvailable) * 100;
        } else if (currentRow.contributionsUsed > 0 || (remaining !== null && remaining < -0.005)) {
          percentUsed = 100;
        } else {
          percentUsed = 0;
        }
      }

      const lifetimeLimit = accountType === 'fhsa' ? FHSA_LIFETIME_LIMIT : null;
      const lifetimeRemaining =
        lifetimeLimit !== null
          ? round2(Math.max(0, lifetimeLimit - currentRow.lifetimeContributions))
          : null;

      return {
        asOfYear,
        accountType,
        label,
        hasConfiguredRoom,
        carryIn: currentRow.carryIn,
        expiredCarryForward: currentRow.expiredCarryForward,
        newRoomAddedThisYear: currentRow.newRoomAdded,
        withdrawalsRestoredThisYear: currentRow.withdrawalsRestored,
        totalAvailableRoom: totalAvailable,
        usedThisYear: currentRow.contributionsUsed,
        contributionCountThisYear: currentRow.contributionCount,
        withdrawalsThisYear: currentRow.withdrawalsThisYear,
        pendingNextYearRestoral: currentRow.pendingNextYearRestoral,
        remainingRoom: remaining,
        percentUsed,
        isOverContributed: currentRow.isOverContributed,
        lifetimeContributions: currentRow.lifetimeContributions,
        lifetimeLimit,
        lifetimeRemaining,
        note: currentRow.note,
        history,
      };
    },
  );

  return {
    asOfYear,
    years,
    byType,
  };
}

export function getAvailableRoomYears(
  roomConfigs: ContributionRoomConfig[],
  transactions: InvestmentTransaction[],
): number[] {
  const years = new Set<number>([new Date().getFullYear()]);
  for (const cfg of roomConfigs) {
    if (cfg.year >= 2000 && cfg.year <= 2100) {
      years.add(cfg.year);
    }
  }
  for (const tx of transactions) {
    const calYear = getCalendarYear(tx.date);
    years.add(calYear);
    if (tx.taxYear >= 2000 && tx.taxYear <= 2100) {
      years.add(tx.taxYear);
    }
  }
  return Array.from(years).sort((a, b) => b - a);
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
