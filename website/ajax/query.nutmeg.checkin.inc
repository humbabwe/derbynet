<?php
// NutmegDerby: everything the Check-In tab needs, in one request.
//
// GET query=nutmeg.checkin
//
// Returns:
//   dens:  [{partitionid, name, count}]
//   racers: [{racerid, carnumber, firstname, lastname, partitionid, den,
//             weight, passed, scheduled, headshot, carphoto}]
//            (headshot/carphoto are thumbnail URLs, or null if no photo yet)
//   racing-started: true once any heat has a result (roster is then locked)
//   max-weight: weight limit in ounces (raceinfo 'nutmeg-max-weight', default 5.0)
//   weight-ok: false if the database needs its schema updated for weights

require_once('inc/photo-config.inc');
require_once('inc/schema_version.inc');
require_once('inc/partitions.inc');

if (!have_permission(CHECK_IN_RACERS_PERMISSION)) {
  json_not_authorized();
} else {
  $weight_ok = schema_version() >= WEIGHT_SCHEMA;

  $dens = array();
  $stmt = $db->prepare('SELECT partitionid, name, sortorder,'
                       .' (SELECT COUNT(*) FROM RegistrationInfo'
                       .'  WHERE RegistrationInfo.partitionid = Partitions.partitionid) AS count'
                       .' FROM Partitions ORDER BY sortorder, name');
  $stmt->execute();
  foreach ($stmt as $row) {
    $dens[] = array('partitionid' => $row['partitionid'],
                    'name' => $row['name'],
                    'count' => $row['count']);
  }

  $headshots = headshots();
  $carphotos = car_photo_repository();

  $racers = array();
  $stmt = $db->prepare('SELECT racerid, carnumber, firstname, lastname,'
                       .' RegistrationInfo.partitionid AS partitionid,'
                       .' Partitions.name AS den,'
                       .' imagefile, carphoto, passedinspection,'
                       .($weight_ok ? ' weight,' : ' NULL AS weight,')
                       .' EXISTS(SELECT 1 FROM RaceChart'
                       .'        WHERE RaceChart.racerid = RegistrationInfo.racerid) AS scheduled'
                       .' FROM RegistrationInfo'
                       .' LEFT JOIN Partitions'
                       .'   ON RegistrationInfo.partitionid = Partitions.partitionid'
                       .' ORDER BY lastname, firstname');
  $stmt->execute();
  foreach ($stmt as $row) {
    $racers[] = array(
      'racerid' => $row['racerid'],
      'carnumber' => $row['carnumber'],
      'firstname' => $row['firstname'],
      'lastname' => $row['lastname'],
      'partitionid' => $row['partitionid'],
      'den' => $row['den'],
      'weight' => is_null($row['weight']) ? null : 0.0 + $row['weight'],
      'passed' => $row['passedinspection'] ? true : false,
      'scheduled' => $row['scheduled'] ? true : false,
      'headshot' => empty($row['imagefile']) ? null
                    : $headshots->url_for_racer($row, RENDER_THUMBNAIL),
      'carphoto' => empty($row['carphoto']) ? null
                    : $carphotos->url_for_racer($row, RENDER_THUMBNAIL));
  }

  $started = read_single_value('SELECT COUNT(*) FROM RaceChart'
                               .' WHERE roundid <> :testround'
                               .' AND (finishtime IS NOT NULL OR finishplace IS NOT NULL)',
                               array(':testround' => TIMER_TEST_ROUNDID), 0) > 0;

  json_out('dens', $dens);
  json_out('racers', $racers);
  json_out('racing-started', $started);
  json_out('max-weight', 0.0 + read_raceinfo('nutmeg-max-weight', 5.0));
  json_out('weight-ok', $weight_ok);
  json_out('can-add-den', have_permission(CONTROL_RACE_PERMISSION));
  json_success();
}
?>
