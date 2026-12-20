/** Prints random schedules for make-dateutil-fixture.py. Same seed, same output. */
import { randomFrom, randomSchedule } from '../support/helpers.js';

const random = randomFrom(20261220);
for (let i = 0; i < 3000; i += 1) console.log(JSON.stringify(randomSchedule(random)));
