assembly "White oak coffee table"

size length = 1100 "Room for a tray and books"
size width = 580 "Keeps the table easy to reach across"
size height = 430 "Puts the surface near typical sofa seat height"
size top_thickness = 25 "Gives the solid wood top a substantial edge"
size leg_width = 48 "Leaves wood between the two mortises at each corner"
size end_inset = 85 "Sets the outside leg faces back from the tabletop ends"
size side_inset = 65 "Sets the outside leg faces back from the tabletop sides"
size apron_height = 80 "Provides room for shoulders above and below each tenon"
size apron_thickness = 22 "Provides shoulders on both sides of each tenon"
size apron_drop = 8 "Leaves a narrow reveal below the tabletop"
size tenon_width = 10 "Leaves 6 mm shoulders on both sides of the apron"
size tenon_height = 44 "Leaves 18 mm shoulders above and below"
size tenon_depth = 16 "Keeps adjacent mortises from intersecting"

let x = length / 2 - end_inset - leg_width / 2
let y = width / 2 - side_inset - leg_width / 2
let long_span = 2 * x - leg_width
let short_span = 2 * y - leg_width
let leg_height = height - top_thickness

use top = tabletop(length: length, width: width, thickness: top_thickness)
use near_left = leg(width: leg_width, height: leg_height, apron_height: apron_height, apron_drop: apron_drop, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use near_right = leg(width: leg_width, height: leg_height, apron_height: apron_height, apron_drop: apron_drop, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use far_right = leg(width: leg_width, height: leg_height, apron_height: apron_height, apron_drop: apron_drop, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use far_left = leg(width: leg_width, height: leg_height, apron_height: apron_height, apron_drop: apron_drop, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use near_apron = apron(span: long_span, height: apron_height, thickness: apron_thickness, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use far_apron = apron(span: long_span, height: apron_height, thickness: apron_thickness, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use left_apron = apron(span: short_span, height: apron_height, thickness: apron_thickness, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)
use right_apron = apron(span: short_span, height: apron_height, thickness: apron_thickness, tenon_width: tenon_width, tenon_height: tenon_height, tenon_depth: tenon_depth)

put top.underside on [0, 0, leg_height]
put near_left.seat on top.underside + [-x, -y, 0]
put near_right.seat on top.underside + [x, -y, 0] turned 90 deg
put far_right.seat on top.underside + [x, y, 0] turned 180 deg
put far_left.seat on top.underside + [-x, y, 0] turned 270 deg

put near_apron.shoulder on near_left.apron_x
put right_apron.shoulder on near_right.apron_x
put far_apron.shoulder on far_right.apron_x
put left_apron.shoulder on far_left.apron_x
