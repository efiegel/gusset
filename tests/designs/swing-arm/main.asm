assembly "Swing arm"
use post
use arm(length: 120)
joint swing = revolute(post.seat, arm.underside, -90..90 deg, at: 0 deg, facing: true)
