<?php
// NutmegDerby: settings that belong to NutmegDerby itself rather than to
// DerbyNet (DerbyNet's own settings go through settings.write).
//
// POST action=nutmeg.settings
//   max-weight: car weight limit in ounces, more than 0 and at most 20

if (!have_permission(SET_UP_PERMISSION)) {
  json_not_authorized();
} else if (!isset($_POST['max-weight'])) {
  json_failure('nothing', 'No setting to change.');
} else {
  $w = trim($_POST['max-weight']);
  if (!is_numeric($w) || $w <= 0 || $w > 20) {
    json_failure('bad-weight', 'The weight limit should be a number of ounces, like 5.');
  } else {
    write_raceinfo('nutmeg-max-weight', strval(0.0 + $w));
    json_out('max-weight', 0.0 + read_raceinfo('nutmeg-max-weight', 5.0));
    json_success();
  }
}
?>
