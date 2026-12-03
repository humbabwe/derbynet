<?php @session_start(); ?>
<?php
// NutmegDerby: a simpler, three-tab front end for running a race with DerbyNet.
//
// This page doesn't change the race engine.  Everything it does goes through
// the same ajax actions (action.php) the regular DerbyNet pages use.
//
// Tabs: 1) Check-In, 2) Race Day, 3) Results.  Setup lives behind the gear icon.

require_once('inc/data.inc');
require_once('inc/authorize.inc');
session_write_close();

require_permission(CHECK_IN_RACERS_PERMISSION);

$tabs = array(
  array('id' => 'checkin', 'num' => '1', 'label' => 'Check-In',
        'sub' => 'Add racers, photos, weigh-in'),
  array('id' => 'race',    'num' => '2', 'label' => 'Race Day',
        'sub' => 'One button runs each heat'),
  array('id' => 'results', 'num' => '3', 'label' => 'Results',
        'sub' => 'Standings and awards'),
);
?><!DOCTYPE html>
<html lang="en">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>NutmegDerby</title>
<link rel="stylesheet" type="text/css" href="css/nutmeg.css"/>
<script type="text/javascript" src="js/jquery.js"></script>
<script type="text/javascript" src="js/nutmeg.js"></script>
</head>
<body>
<div id="nd-app">

<header id="nd-header">
  <div class="nd-brand">
    <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><rect x="1" y="1" width="32" height="32" rx="6" fill="#ffffff"/><rect x="5" y="5" width="8" height="8" fill="#14213d"/><rect x="21" y="5" width="8" height="8" fill="#14213d"/><rect x="13" y="13" width="8" height="8" fill="#14213d"/><rect x="5" y="21" width="8" height="8" fill="#14213d"/><rect x="21" y="21" width="8" height="8" fill="#14213d"/></svg>
    <div>
      <div class="nd-title">NutmegDerby</div>
      <div class="nd-subtitle">Pinewood Derby race manager</div>
    </div>
  </div>
  <a id="nd-gear" href="setup.php" title="Event settings (lanes, timer, scoring)"
     aria-label="Event settings (lanes, timer, scoring)">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>
  </a>
</header>

<nav id="nd-tabs" aria-label="Steps">
<?php foreach ($tabs as $t) { ?>
  <button type="button" class="nd-tab" data-tab="<?php echo $t['id']; ?>">
    <span class="nd-tab-num"><?php echo $t['num']; ?></span>
    <span class="nd-tab-text">
      <span class="nd-tab-label"><?php echo $t['label']; ?></span>
      <span class="nd-tab-sub"><?php echo $t['sub']; ?></span>
    </span>
  </button>
<?php } ?>
</nav>

<main id="nd-main">
  <section class="nd-panel" id="nd-panel-checkin" data-tab="checkin">
    <div class="nd-card nd-placeholder">
      <h2>Check-In</h2>
      <p>Adding racers, photos and weigh-in will go here (step 2).</p>
    </div>
  </section>

  <section class="nd-panel" id="nd-panel-race" data-tab="race">
    <div class="nd-card nd-card-dark nd-placeholder">
      <h2>Race Day</h2>
      <p>The big &ldquo;Run next heat&rdquo; button and on-deck list will go here (step 3).</p>
    </div>
  </section>

  <section class="nd-panel" id="nd-panel-results" data-tab="results">
    <div class="nd-card nd-placeholder">
      <h2>Results</h2>
      <p>Den standings, award reveals and export will go here (step 4).</p>
    </div>
  </section>
</main>

</div>
</body>
</html>
