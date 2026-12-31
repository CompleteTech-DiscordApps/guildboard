"""Exact T11 rate and eligibility sensitivity accounting for one window."""

from collections.abc import Mapping
from fractions import Fraction


MAX_EXCLUSION_REASONS = 64
MAX_REASON_LENGTH = 64


def _count(value):
    return type(value) is int and value >= 0


def _comparison(rate, objective):
    if rate is None:
        return None
    return rate >= objective


def evaluate_t11_eligibility_interval_v1(
        *, good, bad, eligible_unknown, unknown_eligibility, exclusions,
        eligible_total, total_attempts, objective_numerator,
        objective_denominator):
    """Evaluate supplied counts without inferring eligibility or outcomes.

    ``eligible_total`` must equal good + bad + eligible_unknown. The overall
    total must also include separately classified exclusions and attempts
    whose eligibility is unknown. Objective values are an exact fraction in
    [0, 1]. Rates are returned as :class:`fractions.Fraction`, never floats.
    """
    counts = (good, bad, eligible_unknown, unknown_eligibility,
              eligible_total, total_attempts, objective_numerator,
              objective_denominator)
    if not all(_count(value) for value in counts):
        raise ValueError("counts and objective must be nonnegative integers")
    if objective_denominator == 0 or objective_numerator > objective_denominator:
        raise ValueError("objective must be a fraction from zero through one")
    if not isinstance(exclusions, Mapping) or len(exclusions) > MAX_EXCLUSION_REASONS:
        raise ValueError("invalid classified exclusions")

    checked_exclusions = {}
    for reason, count in exclusions.items():
        if (type(reason) is not str or not reason or len(reason) > MAX_REASON_LENGTH
                or not _count(count)):
            raise ValueError("invalid classified exclusion")
        checked_exclusions[reason] = count

    expected_eligible = good + bad + eligible_unknown
    excluded_total = sum(checked_exclusions.values())
    if eligible_total != expected_eligible:
        raise ValueError("eligible total contradicts eligible outcome counts")
    if total_attempts != eligible_total + unknown_eligibility + excluded_total:
        raise ValueError("total attempts contradict supplied category counts")

    objective = Fraction(objective_numerator, objective_denominator)
    if eligible_total:
        lower = Fraction(good, eligible_total)
        upper = Fraction(good + eligible_unknown, eligible_total)
        if lower >= objective:
            known_meets_objective = True
        elif upper < objective:
            known_meets_objective = False
        else:
            known_meets_objective = None
        rate_interval = (lower, upper)
    else:
        lower = upper = None
        known_meets_objective = None
        rate_interval = None

    with_unknown_as_failures_total = eligible_total + unknown_eligibility
    failure_rate = (Fraction(good, with_unknown_as_failures_total)
                    if with_unknown_as_failures_total else None)
    success_rate = (Fraction(good + unknown_eligibility,
                             with_unknown_as_failures_total)
                    if with_unknown_as_failures_total else None)
    failure_comparison = _comparison(failure_rate, objective)
    success_comparison = _comparison(success_rate, objective)

    return {
        "good": good,
        "bad": bad,
        "eligible_unknown": eligible_unknown,
        "unknown_eligibility": unknown_eligibility,
        "eligible_total": eligible_total,
        "exclusions": checked_exclusions,
        "excluded_total": excluded_total,
        "total_attempts": total_attempts,
        "objective": objective,
        "known_eligible_rate_interval": rate_interval,
        "known_eligible_meets_objective": known_meets_objective,
        "unknown_eligibility_if_failures": {
            "rate": failure_rate,
            "meets_objective": failure_comparison,
        },
        "unknown_eligibility_if_successes": {
            "rate": success_rate,
            "meets_objective": success_comparison,
        },
        "unknown_eligibility_could_change_objective_comparison": (
            failure_comparison is not None
            and success_comparison is not None
            and failure_comparison != success_comparison
        ),
        "coverage_complete": eligible_unknown == 0 and unknown_eligibility == 0,
        "pass": (eligible_total > 0
                 and eligible_unknown == 0
                 and unknown_eligibility == 0
                 and lower >= objective),
    }
