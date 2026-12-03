<?php
// NutmegDerby: everything the Results tab needs, in one request.
//
// GET query=nutmeg.results
//
// Standings and awards come straight from DerbyNet's own StandingsOracle and
// compute_awards_for_presentation(), so they match DerbyNet's standings screen
// and Awards Presentation page exactly.
//
// Returns:
//   groups: one per den (plus any pack final), in racing order:
//     [{roundid, classid, name, aggregate, passed, heats, heats_run, status,
//       standings: [{place, racerid, carnumber, name, carphoto, score, best, heats}]}]
//     status: 'not-started', 'racing' (partway through) or 'done'.
//     place is a number, or a string like 'T2' for a tie.
//     score is the average time (or points); best is the best heat time (or
//     finish place, e.g. '1st').  Show times with 'decimals' digits.
//   awards: [{key, name, type, classid, recipient, carnumber, place}]
//     in presentation order.  DerbyNet computes speed awards from whatever has
//     run so far, so the Results tab decides which ones are final.
//   current-award: {key, reveal} what the awards screen is showing now
//   pack-calc: 0 = pack trophies use all dens combined; a classid = use that
//     pack final's results
//   use-points, decimals, can-present

require_once('inc/standings.inc');
require_once('inc/awards.inc');
require_once('inc/name-mangler.inc');
require_once('inc/photo-config.inc');
require_once('inc/rounds.inc');
require_once('inc/partitions.inc');

if (!have_permission(VIEW_RACE_RESULTS_PERMISSION)) {
  json_not_authorized();
} else {
  $name_style = read_name_style();
  $use_points = read_raceinfo_boolean('use-points');
  $time_format = get_finishtime_formatting_string();
  $car_render = car_photo_repository()->lookup(RENDER_THUMBNAIL);

  $oracle = new StandingsOracle();

  // Car photos for everyone with results
  $photos = array();
  foreach ($db->query('SELECT racerid, carphoto FROM RegistrationInfo'
                      .' WHERE carphoto IS NOT NULL AND carphoto <> \'\'') as $row) {
    $photos[$row['racerid']] = $car_render->url_for_file($row['carphoto'], $row['racerid']);
  }

  $fmt = function($v) use ($use_points, $time_format) {
    if (is_null($v)) return null;
    return $use_points ? 0 + $v : 0.0 + sprintf($time_format, $v);
  };

  // Standings for one round, best first
  $round_standings = function($roundid) use ($oracle, $name_style, $photos, $fmt, $use_points) {
    $key = stkey_round($roundid);
    $out = array();
    foreach ($oracle->result_summary as $row) {
      if ($row['roundid'] != $roundid || !isset($row['outcome'][$key])) continue;
      $out[] = array('place' => $row['outcome'][$key],
                     'racerid' => $row['racerid'],
                     'carnumber' => $row['carnumber'],
                     'name' => mangled_name($row, $name_style),
                     'carphoto' => isset($photos[$row['racerid']]) ? $photos[$row['racerid']] : null,
                     'score' => $fmt($row['avg']),
                     // With points, the "best" heat is the lowest finish place
                     'best' => $use_points ? ordinal($row['best']) : $fmt($row['best']),
                     'heats' => 0 + $row['base']);
    }
    usort($out, function($a, $b) {
      return intval(ltrim($a['place'], 'T')) - intval(ltrim($b['place'], 'T'));
    });
    return $out;
  };

  // The highest round of each class is the one that counts for its standings.
  $last_round = array();
  foreach (all_rounds_with_counts() as $r) {
    $last_round[$r['classid']] = $r;  // ordered by class, round
  }

  $groups = array();
  foreach ($last_round as $classid => $r) {
    if ($r['class'] == DEFAULT_PARTITION_NAME) continue;
    $heats = 0 + $r['heats_scheduled'];
    $run = 0 + $r['heats_run'];
    if ($run == 0) {
      $status = 'not-started';
    } else if ($run < $heats) {
      $status = 'racing';
    } else {
      $status = 'done';
    }
    $groups[] = array('roundid' => 0 + $r['roundid'],
                      'classid' => 0 + $classid,
                      'name' => $r['class'],
                      'aggregate' => $r['aggregate'] ? true : false,
                      'passed' => 0 + $r['passed'],
                      'heats' => $heats,
                      'heats_run' => $run,
                      'status' => $status,
                      'standings' => $run > 0 ? $round_standings($r['roundid']) : array());
  }

  // ---- Awards, in the order DerbyNet presents them ----
  list($awards) = compute_awards_for_presentation();
  $award_list = array();
  foreach ($awards as $aw) {
    $award_list[] = array('key' => $aw['awardkey'],
                          'name' => $aw['awardname'],
                          'type' => $aw['awardtype'],
                          'classid' => isset($aw['classid']) ? 0 + $aw['classid'] : 0,
                          'recipient' => $aw['racerid'] ? mangled_name($aw, $name_style) : null,
                          'carnumber' => $aw['carnumber'],
                          'place' => isset($aw['place']) ? $aw['place'] : null);
  }

  json_out('groups', $groups);
  json_out('awards', $award_list);
  json_out('current-award', array('key' => read_raceinfo('current_award_key', ''),
                                  'reveal' => read_raceinfo_boolean('reveal_current_award')));
  json_out('pack-calc', 0 + read_raceinfo('full-field-calc', 0));
  json_out('use-points', $use_points);
  json_out('decimals', preg_match('/\.(\d+)f/', $time_format, $m) ? 0 + $m[1] : 3);
  json_out('can-present', have_permission(PRESENT_AWARDS_PERMISSION));
  json_success();
}
?>
