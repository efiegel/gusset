assembly "Bench"
units mm show in
size long = 900 within 600..1400 "Between the legs, end to end"
size deep = 260 within 200..400 "Between the legs, front to back"
size tall = 410 within 380..460 "Height of the legs"
use top(long: long, deep: deep)
use legs = leg(tall: tall, copies: 4)
use side_rails = rail(long: long - 45, copies: 2)
use end_rails = rail(long: deep - 45, copies: 2)

frame leg_1 = [-long / 2, -deep / 2, 0]
frame leg_2 = [long / 2, -deep / 2, 0]
frame leg_3 = [-long / 2, deep / 2, 0]
frame leg_4 = [long / 2, deep / 2, 0]
put legs[0].foot on leg_1
put legs[1].foot on leg_2
put legs[2].foot on leg_3
put legs[3].foot on leg_4
frame front = [0, -deep / 2, tall]
frame back = [0, deep / 2, tall]
frame left = [-long / 2, 0, tall] turned 90 deg
frame right = [long / 2, 0, tall] turned 90 deg
put side_rails[0].top on front
put side_rails[1].top on back
put end_rails[0].top on left
put end_rails[1].top on right
frame seat = [0, 0, tall]
put top.under on seat
