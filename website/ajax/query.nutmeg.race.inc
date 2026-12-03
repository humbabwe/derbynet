<?php
// NutmegDerby: everything the Race Day tab needs, in one request.
//
// GET query=nutmeg.race
//
// Returns:
//   groups: racing groups (one per den, plus any pack final), in racing order:
//     [{roundid, classid, name, round, aggregate, nodata, passed, scheduled,
//       heats, heats_run, next_heat, rebuild, late, status}]
//     next_heat: first heat with no results yet (0 if none), for resuming a
//     den that was paused partway through.
//     status is one of 'waiting' (fewer than 2 racers checked in), 'ready'
//     (needs heats built or rebuilt), 'scheduled', 'racing', 'done'.
//     nodata is true for the "Default" (no den yet) group.
//   racing: true if DerbyNet's racing mode is on
//   current: {roundid, heat, group, heats, lanes: [{lane, carnumber, name,
//             carphoto, result}]}  (or null)
//   last: {roundid, heat, group, lanes: [...]} the most recently finished heat
//   ondeck: [{heat, lanes: [...]}] the next two heats of the current group
//   timer: {state, message, lanes}
//   lane-count, results-exist, can-control

require_once('inc/autoadvance.inc');
require_once('inc/json-timer-state.inc');
require_once('inc/last-heat.inc');
require_once('inc/name-mangler.inc');
require_once('inc/ordinals.inc');
require_once('inc/partitions.inc');
require_once('inc/photo-config.inc');
require_once('inc/rounds.inc');

if (!have_permission(CHECK_IN_RACERS_PERMISSION)) {
  json_not_authorized();
} else {
  $now = get_running_round();
  $racing = $now['now_racing'] ? true : false;
  $name_style = read_name_style();
  $time_format = get_finishtime_formatting_string();
  $use_points = $now['use_points'];
  $car_render = car_photo_repository()->lookup(RENDER_THUMBNAIL);

  // ---- Racing groups ----
  $groups = array();
  $names = array();
  $next_heat_stmt = $db->prepare('SELECT MIN(heat) FROM RaceChart WHERE roundid = :roundid'
                                 .' AND finishtime IS NULL AND finishplace IS NULL');
  foreach (all_rounds_with_counts() as $r) {
    $names[$r['roundid']] = $r['class'];
    $heats = 0 + $r['heats_scheduled'];
    $run = 0 + $r['heats_run'];
    $rebuild = $run == 0 && $heats > 0 && ($r['unscheduled'] > 0 || @$r['departed'] > 0);
    if ($heats > 0 && $run >= $heats) {
      $status = 'done';
    } else if ($racing && $now['roundid'] == $r['roundid']) {
      $status = 'racing';
    } else if ($heats > 0 && !$rebuild) {
      $status = 'scheduled';
    } else if ($r['passed'] >= 2) {
      $status = 'ready';
    } else {
      $status = 'waiting';
    }
    $groups[] = array('roundid' => $r['roundid'],
                      'classid' => $r['classid'],
                      'name' => $r['class'],
                      'round' => $r['round'],
                      'aggregate' => $r['aggregate'] ? true : false,
                      'nodata' => $r['class'] == DEFAULT_PARTITION_NAME,
                      'passed' => 0 + $r['passed'],
                      'heats' => $heats,
                      'heats_run' => $run,
                      'next_heat' => ($run > 0 && $run < $heats)
                          ? 0 + read_single_value($next_heat_stmt->queryString,
                                                  array(':roundid' => $r['roundid']), 0)
                          : 0,
                      'rebuild' => $rebuild,
                      // Checked-in cars not in the heats of a den that's partway through
                      'late' => ($run > 0 && $run < $heats) ? 0 + $r['unscheduled'] : 0,
                      'status' => $status);
  }

  // ---- Lanes of one heat ----
  $heat_stmt = $db->prepare('SELECT lane, racerid, firstname, lastname, carnumber, carphoto,'
                            .' finishtime, finishplace, completed'
                            .' FROM RaceChart'
                            .' INNER JOIN RegistrationInfo USING (racerid)'
                            .' WHERE roundid = :roundid AND heat = :heat'
                            .' ORDER BY lane');
  $heat_lanes = function($roundid, $heat) use ($heat_stmt, $name_style, $time_format,
                                               $use_points, $car_render) {
    $heat_stmt->execute(array(':roundid' => $roundid, ':heat' => $heat));
    $lanes = array();
    foreach ($heat_stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
      $result = null;
      if (!empty($row['completed'])) {
        $result = $use_points ? ordinal($row['finishplace'])
                              : sprintf($time_format, $row['finishtime']);
      }
      $lanes[] = array('lane' => 0 + $row['lane'],
                       'racerid' => $row['racerid'],
                       'carnumber' => $row['carnumber'],
                       'name' => mangled_name($row, $name_style),
                       'carphoto' => empty($row['carphoto']) ? null
                                     : $car_render->url_for_file($row['carphoto'], $row['racerid']),
                       'time' => is_null($row['finishtime']) ? null : 0.0 + $row['finishtime'],
                       'place' => is_null($row['finishplace']) ? null : 0 + $row['finishplace'],
                       'result' => $result);
    }
    return $lanes;
  };
  $heat_count = function($roundid) {
    return 0 + read_single_value('SELECT MAX(heat) FROM RaceChart WHERE roundid = :roundid',
                                 array(':roundid' => $roundid), 0);
  };

  // ---- Current heat and on-deck ----
  $current = null;
  $ondeck = array();
  if ($now['roundid'] > 0 && @$now['heat'] > 0) {
    $current = array('roundid' => $now['roundid'],
                     'heat' => 0 + $now['heat'],
                     'group' => @$names[$now['roundid']],
                     'heats' => $heat_count($now['roundid']),
                     'lanes' => $heat_lanes($now['roundid'], $now['heat']));
    for ($h = $now['heat'] + 1; $h <= $current['heats'] && count($ondeck) < 2; ++$h) {
      $ondeck[] = array('heat' => $h, 'lanes' => $heat_lanes($now['roundid'], $h));
    }
  }

  // ---- Last finished heat ----
  $last = null;
  $lh = get_last_heat();
  if (count($lh) >= 2 && $lh[0] > 0) {
    $last = array('roundid' => 0 + $lh[0],
                  'heat' => 0 + $lh[1],
                  'group' => @$names[$lh[0]],
                  'lanes' => $heat_lanes($lh[0], $lh[1]));
  }

  json_out('groups', $groups);
  json_out('racing', $racing);
  json_out('current', $current);
  json_out('ondeck', $ondeck);
  json_out('last', $last);
  json_out('timer', json_timer_state());
  json_out('lane-count', 0 + get_lane_count());
  json_out('results-exist',
           read_single_value('SELECT COUNT(*) FROM RaceChart'
                             .' WHERE roundid <> :testround'
                             .' AND (finishtime IS NOT NULL OR finishplace IS NOT NULL)',
                             array(':testround' => TIMER_TEST_ROUNDID), 0) > 0);
  json_out('can-control', have_permission(CONTROL_RACE_PERMISSION));
  json_success();
}
?>
