"""Records what python-dateutil answers for random schedules.

    node scripts/make-fixture-rules.js | python3 scripts/make-dateutil-fixture.py

The result is committed, so running the tests needs neither Python nor dateutil.
dateutil is a separate implementation by other people. Agreement with it means
more than agreement with expectations written by the author of this program.
"""

import itertools
import json
import pathlib
import sys
import warnings

import dateutil
from dateutil.rrule import rrulestr

LIMIT = 12
TARGET = pathlib.Path(__file__).parent.parent / "test/fixtures/dateutil.json"

warnings.simplefilter("ignore")
cases = []
crashed = []
for line in sys.stdin:
    text = json.loads(line)
    try:
        days = [d.strftime("%Y-%m-%d") for d in itertools.islice(rrulestr(text), LIMIT)]
    except IndexError:
        # dateutil 2.9.0 fails on some positions, such as the 20th Monday of a month.
        crashed.append(text)
        continue
    cases.append([text, days])

rows = ",\n".join(json.dumps(case) for case in cases)
TARGET.write_text(
    f'{{"source": "python-dateutil {dateutil.__version__}", "limit": {LIMIT},\n"crashed": {json.dumps(crashed)},\n"cases": [\n{rows}\n]}}\n'
)
print(f"{len(cases)} cases, {sum(1 for _, days in cases if not days)} of them empty, dateutil crashed on {len(crashed)}")
