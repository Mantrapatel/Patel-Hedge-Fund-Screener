"""NYSE core equity schedule, checked 2026-12-16 at https://www.nyse.com/trade/hours-calendars."""
from datetime import date, timedelta

# Shortened trading days still require a close. Review exceptions against exchange notices.
HOLIDAYS = frozenset("""
2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25
2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25
2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31
2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24
2028-01-17 2028-02-21 2028-04-14 2028-05-29 2028-06-19
2028-07-04 2028-09-04 2028-11-23 2028-12-25
""".split())


def check_schedule(days):
    """Check only the overlap of the supplied series and the published calendar."""
    if not days:
        return
    observed = set(days)
    cursor = max(date.fromisoformat(min(days)), date(2026, 1, 1))
    end = min(date.fromisoformat(max(days)), date(2028, 12, 31))
    while cursor <= end:
        key = cursor.isoformat()
        scheduled = cursor.weekday() < 5 and key not in HOLIDAYS
        if scheduled != (key in observed):
            reason = "Missing scheduled session" if scheduled else "Unexpected session"
            raise ValueError(f"{reason} {key}. Check NYSE calendar and exceptional closures.")
        cursor += timedelta(days=1)
