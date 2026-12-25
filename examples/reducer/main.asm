assembly "Gear reducer, 4 to 1"
size apart = 100 "Module 2, with 20 and 80 teeth"

use housing(apart: apart)
use cover(apart: apart)
use fast = fast_shaft
use slow = slow_shaft
use gear
use bearings = bearing(copies: 4)
use spacer
use key = gear_key

put housing.fast on [0, 0, 0]
put cover.fast on housing.fast
put bearings[0].middle on housing.fast along x
put bearings[1].middle on housing.slow along x
put bearings[2].middle on cover.far_fast along x
put bearings[3].middle on cover.far_slow along x
joint turn = revolute(housing.fast along x, fast.left along x, at: 0 deg)
joint out = revolute(housing.slow along x, slow.left along x, at: 0 deg)
put gear.middle on slow.gear
put spacer.end on slow.spacer
put key.seat on slow.key
bolt rim = "M6 8.8" at cover.bolts "Holds the cover's two bearings"
