"""Deterministic byte-range schedules for the offline snapshot page fixture."""
import json
import random


def exhaustive_partitions(length, *, maximum=8):
    """Yield every ordered, non-empty partition of a small byte string."""
    if type(length) is not int or type(maximum) is not int or not 1 <= length <= maximum:
        raise ValueError('length must be a bounded positive integer')
    for cuts in range(1 << (length - 1)):
        starts = [0]
        starts.extend(position for position in range(1, length)
                      if cuts & (1 << (position - 1)))
        yield tuple((start, starts[index + 1] if index + 1 < len(starts) else length)
                    for index, start in enumerate(starts))


def seeded_partitions(length, *, seed, count=32, maximum=65536, max_pages=32):
    """Yield bounded repeatable partitions for a larger payload."""
    if (type(length) is not int or type(seed) is not int or type(count) is not int
            or type(maximum) is not int or type(max_pages) is not int
            or not 1 <= length <= maximum or not 1 <= count <= 256
            or not 1 <= max_pages <= 128):
        raise ValueError('invalid partition bounds')
    rng = random.Random(seed)
    for _ in range(count):
        page_count = rng.randint(1, min(max_pages, length))
        cuts = sorted(rng.sample(range(1, length), page_count - 1))
        starts = [0, *cuts]
        ends = [*cuts, length]
        yield tuple(zip(starts, ends))


def minimize_schedule(schedule, still_fails):
    """Greedily remove redundant deliveries while retaining a reproducing failure."""
    reduced = list(schedule)
    if not still_fails(tuple(reduced)):
        raise ValueError('schedule does not reproduce the failure')
    index = 0
    while index < len(reduced):
        candidate = reduced[:index] + reduced[index + 1:]
        if candidate and still_fails(tuple(candidate)):
            reduced = candidate
        else:
            index += 1
    return tuple(reduced)


def schedule_diagnostic(schedule, *, seed=None):
    """Return payload-free, stable schedule metadata suitable for test failures."""
    return json.dumps({
        'seed': seed,
        'pages': [{'offset': start, 'length': end - start} for start, end in schedule],
    }, sort_keys=True, separators=(',', ':'))
