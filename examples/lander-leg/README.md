# Lander leg

This isn't an original design. It follows the landing gear of Apollo's lunar module, and was made to try gusset on a hard problem with a known answer. It was designed from the requirements alone, and
only then set beside what was built, from *Apollo Experience Report: Lunar Module Landing Gear Subsystem* ([NASA TN D-6850](https://ntrs.nasa.gov/citations/19720018253), 1972):

| | This one | Apollo's |
|---|---|---|
| Layout | hanging main strut, two side struts, folding frame | the same |
| Foot, from the craft's middle | 183 in | 167 in, mostly for room in the rocket |
| Main strut's travel | 29 in | 32 in |
| Main strut's crush | one step, 6,740 lb | two steps, 4,500 and then 9,500 lb |
| Side struts' crush | 3,150 lb both ways | 4,500 lb pushed, 5,000 lb pulled |
| Weight of one leg | 172 lb, with a solid metal foot | about 105 lb, with a honeycomb one, and without its heat shielding |

Apollo's is the better leg. Two steps keep a soft landing soft and save the hard one for when it's needed, and its foot is far lighter.

The loads in `leg.fem` come from a separate simulation of 351 landings that isn't in this repository. Friction in the struts, heat from the engine, loose ground, the springs that open the leg and the
lock that holds it folded were left out.
