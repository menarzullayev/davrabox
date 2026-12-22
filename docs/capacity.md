# How much the server carries

Measured on 2026-12-22 by `.github/workflows/load-test.yml` (run it by hand from the Actions page) on a GitHub arm64 runner:
the service under test on two cores, the simulated people on the other two. Production has two arm64 cores as well.

**Read the numbers as an estimate.** The runner's cores are not the production host's, that host also runs other projects, each
service had the two cores to itself here, and the simulated people sit next to the server instead of behind a real network. Two
runs of the same API test differed by a factor of two; the tables show the slower one. Plan with the "comfortable" column.

## Meetings (LiveKit, 720p cameras with simulcast)

| | comfortable | server CPU of 200 % | sent | what happened above it |
|---|--:|--:|--:|---|
| Meetings of 6, everybody on camera | 8 at a time | 92 % | 200 Mbit/s | 12 still clean at 121 %; at 16 the load generator was full, so the server's own limit is not known |
| One large meeting, 6 on camera | 100 watching | 101 % | 316 Mbit/s | at 150 watching 5.9 % of the packets were lost |
| One to one | 50 at a time | 76 % | 259 Mbit/s | 80 still clean at 108 % (generator full) |

These are alternatives, not a sum. LiveKit used up to 1.6 GB of its 2 GB at 80 one-to-one calls. Traffic counts too: 8 meetings
of 6 send about 90 GB an hour.

## Sign-in, home screen, joining

| | result |
|---|---|
| 100 people sign in at the same moment | about 16 a second (password hashing), p50 4.8 s, p95 5.9 s, none failed |
| 100 open the home screen at the same moment | p50 1.6 s, p95 2.0 s, none failed |
| 200 open the home screen at the same moment | p50 4.1 s, p95 6.3 s, none failed |
| 100 join one meeting at the same moment | all in within 0.5 s |

Opening the home screen takes 12 API calls. One office shares one internet address, so `RATE_LIMIT_IP_PER_MINUTE` (6000) lets
about 500 colleagues open the app within a minute.

## Face check-in

| at the same time | `FACE_THREADS=1` (default) | p95 | `FACE_THREADS=2` | p95 |
|--:|--:|--:|--:|--:|
| 1 | 6.4 a second | 157 ms | 9.9 a second | 106 ms |
| 5 | 12.8 | 454 ms | 7.9 | 784 ms |
| 20 | 12.8 | 1.6 s | 8.1 | 2.6 s |
| 50 | 12.7 | 4.0 s | 8.0 | 6.4 s |

The API gives up on the face service after 15 seconds, which about 190 people pressing at the same second would reach (calculated
from the speed above, not tried).

## Not measured

The production host itself; screen sharing; phones on mobile networks; hours-long meetings; a meeting and the morning check-in at
the same time.
