// Two tubes from the frame's pivots to one threaded boss, with a cross tube that carries the shock. All welded.
assembly "Lower arm"
size d = 25.4 "Tubes, outside"
size wall = 1.65
use sleeves = sleeve(copies: 2)
use front = leg(half: 110, long: 320, d: d, boss_d: 28.575, wall: wall)
use rear = leg(half: 110, long: 320, d: d, boss_d: 28.575, wall: wall, mirror: y)
use boss(long: 320, d: 28.575)
use cross(legs_d: d, wall: wall)
use ears = ear(copies: 2)
frame here = [0, 0, 0]
put sleeves[0].middle on here + [0, -110, 0]
put sleeves[1].middle on here + [0, 110, 0]
put front.origin on here
put rear.origin on here
put boss.origin on here
put cross.origin on here
put ears[0].middle on here + [185, -14, 0]
put ears[1].middle on here + [185, 14, 0]
