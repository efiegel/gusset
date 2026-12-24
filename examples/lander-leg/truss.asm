// Holds the side struts' inner ends. Drawn deployed, with the hinge line through the origin. All welded.
assembly "Folding frame"
size d = 60 "Main tubes, outside"
size wall = 3 "Main tubes, wall"
use root = frame_tube(x1: 0, y0: -600, y1: 600, z1: 0, d: d, wall: wall)
use tip = frame_tube(x0: 662, y0: -688, z0: -187, y1: 688, d: d, wall: wall + 1)
use arm_l = frame_tube(y0: 600, y1: 665, d: d, wall: wall)
use arm_r = frame_tube(y0: -600, y1: -665, d: d, wall: wall)
use cross_l = frame_tube(y0: 560, y1: 0, d: 45, wall: 3)
use cross_r = frame_tube(y0: -560, y1: 0, d: 45, wall: 3)
// Stubs that carry the side struts' eyes, 62 past the tube. A 25 mm pin would see 566 MPa here; 40 mm sees 138
use stub_l = frame_tube(x0: 662, y0: 620, z0: -187, y1: 772, d: 40, wall: 12)
use stub_r = frame_tube(x0: 662, y0: -620, z0: -187, y1: -772, d: 40, wall: 12)
// Lugs for the lock brace. They stand outside the tip tube: inside it, the brace would have to sweep through the tube as it folds
use lugs = frame_lug(copies: 4)
frame here = [0, 0, 0]
put root.at on here
put tip.at on here
put arm_l.at on here
put arm_r.at on here
put cross_l.at on here
put cross_r.at on here
put stub_l.at on here
put stub_r.at on here
put lugs[0].at on here + [0, 438, 0]
put lugs[1].at on here + [0, 474, 0]
put lugs[2].at on here + [0, -438, 0]
put lugs[3].at on here + [0, -474, 0]
