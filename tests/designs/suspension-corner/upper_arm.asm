// The same as the lower arm, but smaller and with no shock. All welded.
assembly "Upper arm"
size long = 246
size wall = 1.65
use sleeves = sleeve(copies: 2)
use front = leg(half: 90, long: long, d: 15.875, wall: wall)
use rear = leg(half: 90, long: long, d: 15.875, wall: wall, mirror: y)
use boss(long: long)
frame here = [0, 0, 0]
put sleeves[0].middle on here + [0, -90, 0]
put sleeves[1].middle on here + [0, 90, 0]
put front.origin on here
put rear.origin on here
put boss.origin on here
