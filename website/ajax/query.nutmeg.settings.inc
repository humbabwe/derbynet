<?php
// NutmegDerby: everything the settings (gear) panel needs, in one request.
//
// GET query=nutmeg.settings
//
// Returns:
//   settings: {
//     lanes:          number of lanes on the track
//     unused-lanes:   lane numbers not used for heats (from 'unused-lane-mask')
//     warn-no-timer:  warn on the race screens when no timer is connected
//     max-weight:     car weight limit in ounces ('nutmeg-max-weight', default 5.0)
//     scoring:        0 average all heats, 1 drop slowest heat, 2 single fastest heat
//     use-points:     race by finish place instead of times
//     decimals:       3 or 4 digits after the decimal point for times
//     name-style:     0 first and last name, 1 first name and last initial
//     number-by-den:  each den gets its own hundred (101.., 201..)
//     number-from:    smallest car number, 101 or 1
//     den-trophies, pack-trophies: speed trophies per den / for the whole pack
//     one-trophy-per: at most one speed trophy per racer
//   }
//   schedules-exist: heats are built but not all run, so DerbyNet won't let
//                    the lane setup change
//   unraced:         those groups: [{roundid, name, heats, heats_run}]; the
//                    ones with heats_run 0 can be cleared with schedule.unschedule
//   can-control:     this login may clear heats (schedule.unschedule)
//   results-exist:   some heat has a result (changing scoring changes standings)
//   timer:           {state, message, ...} plus 'name' (timer model, if known)
//   schema-ok:       false if the database needs "Update Schema" on setup.php
//   can-setup:       this login may change settings

require_once('inc/json-timer-state.inc');
require_once('inc/name-mangler.inc');
require_once('inc/car-numbering.inc');
require_once('inc/schema_version.inc');
require_once('inc/rounds.inc');

if (!have_permission(CHECK_IN_RACERS_PERMISSION)) {
  json_not_authorized();
} else {
  $nlanes = 0 + get_lane_count();
  $mask = 0 + read_raceinfo('unused-lane-mask', 0);
  $unused = array();
  for ($i = 0; $i < $nlanes; ++$i) {
    if ($mask & (1 << $i)) {
      $unused[] = $i + 1;
    }
  }

  // Older databases kept "drop slowest" as its own setting (see settings.php)
  $scoring = read_raceinfo('scoring', -1);
  if ($scoring == -1) {
    $scoring = read_raceinfo('drop-slowest') ? 1 : 0;
  }

  list($mult, $smallest) = read_car_numbering_values();

  $timer = json_timer_state();
  $details = json_timer_details();
  $timer['name'] = $details['human'];

  json_out('settings', array(
    'lanes' => $nlanes,
    'unused-lanes' => $unused,
    'warn-no-timer' => warn_no_timer(),
    'max-weight' => 0.0 + read_raceinfo('nutmeg-max-weight', 5.0),
    'scoring' => 0 + $scoring,
    'use-points' => read_raceinfo_boolean('use-points') ? true : false,
    'decimals' => get_finishtime_formatting_string() == '%6.4f' ? 4 : 3,
    'name-style' => 0 + read_name_style(),
    'number-by-den' => intval($mult) != 0,
    'number-from' => intval($smallest) == 1 ? 1 : 101,
    'den-trophies' => 0 + read_raceinfo('n-den-trophies', 3),
    'pack-trophies' => 0 + read_raceinfo('n-pack-trophies', 3),
    'one-trophy-per' => read_raceinfo_boolean('one-trophy-per') ? true : false,
  ));
  // Groups with heats still to run.  Any of these blocks lane changes.  Ones
  // with no heats run yet can be cleared safely (schedule.unschedule deletes
  // the round's whole race chart, results included, so partly-run groups
  // can't be cleared that way).
  $names = array(TIMER_TEST_ROUNDID => 'Timer test');
  foreach (all_rounds_with_counts() as $r) {
    $names[$r['roundid']] = $r['class'];
  }
  $unraced = array();
  $stmt = $db->prepare('SELECT roundid, COUNT(DISTINCT heat) AS heats,'
                       .' COUNT(DISTINCT CASE WHEN COALESCE(completed, \'\') <> \'\''
                       .'                     THEN heat END) AS heats_run'
                       .' FROM RaceChart'
                       .' GROUP BY roundid'
                       .' HAVING SUM(CASE WHEN COALESCE(completed, \'\') = \'\''
                       .'                 THEN 1 ELSE 0 END) > 0');
  $stmt->execute(array());
  foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
    $unraced[] = array('roundid' => 0 + $row['roundid'],
                       'name' => isset($names[$row['roundid']]) ? $names[$row['roundid']]
                                                                : 'Round '.$row['roundid'],
                       'heats' => 0 + $row['heats'],
                       'heats_run' => 0 + $row['heats_run']);
  }
  json_out('schedules-exist', count($unraced) > 0);
  json_out('unraced', $unraced);
  json_out('can-control', have_permission(CONTROL_RACE_PERMISSION));
  json_out('results-exist',
           read_single_value('SELECT COUNT(*) FROM RaceChart'
                             .' WHERE roundid <> :testround'
                             .' AND (finishtime IS NOT NULL OR finishplace IS NOT NULL)',
                             array(':testround' => TIMER_TEST_ROUNDID), 0) > 0);
  json_out('timer', $timer);
  json_out('schema-ok', schema_version() == expected_schema_version());
  json_out('can-setup', have_permission(SET_UP_PERMISSION));
  json_success();
}
?>
