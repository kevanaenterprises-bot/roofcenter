// The parts order and body shop request forms (copied from the shop's "ARIZONA PARTS FORM 2026" / "ARIZONA BODYSHOP 2026" Google Forms)
const PARTS = [
  'L F BELT', 'L R BELT', 'R F BELT', 'R R BELT',
  'L F SASH', 'L R SASH', 'R F SASH', 'R R SASH',
  'L DRIP', 'R DRIP',
  'L 1/4 GLASS', 'L 1/4 MOLDING (WITHOUT GLASS)', 'R 1/4 GLASS', 'R 1/4 MOLDING (WITHOUT GLASS)',
  'L F APPLIQUE', 'L R APPLIQUE', 'R F APPLIQUE', 'R R APPLIQUE',
  'COWL', 'BACK GLASS OUT/IN', 'WINDSHIELD', 'TONNEAU COVER', 'HOOD', 'ROOF', 'DECK LID',
  'R HEADLAMP', 'L HEADLAMP', 'R TAILLAMP', 'L TAILLAMP', 'THIRD BRAKE LIGHT', 'TOUCHUP PAINT', 'L BEDCAP', 'R BEDCAP',
];
const MOULDINGS = ['BLACK', 'CHROME'];
const STATUSES = { requested: 'Requested', ordered: 'Ordered', received: 'Received', done: 'Done', canceled: 'Canceled' };
const KINDS = { parts: 'Parts order', bodyshop: 'Body shop request' };
module.exports = { PARTS, MOULDINGS, STATUSES, KINDS };
