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
  <button type="button" id="nd-gear" title="Event settings (lanes, timer, scoring)"
     aria-label="Event settings (lanes, timer, scoring)">
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>
  </button>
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
    <div id="nd-ci-notice" class="nd-notice" hidden></div>
    <div class="nd-ci-grid">

      <form id="nd-ci-form" class="nd-card nd-form" autocomplete="off">
        <h2 id="nd-ci-form-title">Add a racer</h2>

        <div class="nd-field">
          <label for="nd-ci-name">Racer name</label>
          <input id="nd-ci-name" type="text" placeholder="First and last name" required/>
        </div>

        <div class="nd-field">
          <label for="nd-ci-den">Den</label>
          <select id="nd-ci-den"></select>
          <div id="nd-ci-newden-row" class="nd-inline" hidden>
            <input id="nd-ci-newden" type="text" placeholder="New den name"/>
            <button type="button" id="nd-ci-newden-add" class="nd-btn nd-btn-small">Add den</button>
          </div>
          <button type="button" id="nd-ci-standard-dens" class="nd-linkbtn" hidden>
            Add the standard dens (Lions, Tigers, Wolves, Bears, Webelos, Arrow of Light)
          </button>
        </div>

        <div class="nd-photo-tiles">
          <button type="button" class="nd-photo-tile" data-repo="head">
            <img alt="" hidden/><span>Photo of racer</span>
          </button>
          <button type="button" class="nd-photo-tile" data-repo="car">
            <img alt="" hidden/><span>Photo of car</span>
          </button>
        </div>

        <div class="nd-field">
          <label for="nd-ci-weight">Car weight (oz)</label>
          <input id="nd-ci-weight" type="text" inputmode="decimal" placeholder="e.g. 4.95"/>
          <div id="nd-ci-weight-warn" class="nd-warn" hidden></div>
        </div>

        <label class="nd-check" id="nd-ci-checkin-row">
          <input type="checkbox" id="nd-ci-checkin" checked/> Check in now
        </label>

        <div class="nd-form-buttons">
          <button type="submit" id="nd-ci-submit" class="nd-btn nd-btn-primary">Add &amp; check in</button>
          <button type="button" id="nd-ci-cancel" class="nd-btn nd-btn-plain" hidden>Cancel</button>
        </div>
        <div id="nd-ci-status" class="nd-status" role="status"></div>
      </form>

      <section class="nd-card nd-roster">
        <div class="nd-roster-head">
          <h2>Roster</h2>
          <span id="nd-ci-pill" class="nd-pill"></span>
        </div>
        <input id="nd-ci-search" type="search" placeholder="Find a racer by name, car number or den"/>
        <div id="nd-ci-list" class="nd-roster-list"></div>
      </section>

    </div>

    <dialog id="nd-camera">
      <h2 id="nd-camera-title">Take a photo</h2>
      <video id="nd-camera-video" autoplay playsinline muted></video>
      <div id="nd-camera-msg" class="nd-status"></div>
      <select id="nd-camera-device" hidden></select>
      <div class="nd-form-buttons">
        <button type="button" id="nd-camera-snap" class="nd-btn nd-btn-primary">Take photo</button>
        <button type="button" id="nd-camera-file" class="nd-btn nd-btn-plain">Choose a file instead</button>
        <button type="button" id="nd-camera-close" class="nd-btn nd-btn-plain">Cancel</button>
      </div>
      <input id="nd-camera-input" type="file" accept="image/jpeg,image/png" hidden/>
    </dialog>
  </section>

  <section class="nd-panel" id="nd-panel-race" data-tab="race">
    <div id="nd-rd-notice" class="nd-notice" hidden></div>
    <div class="nd-rd-grid">

      <section class="nd-card nd-card-dark nd-rd-main">
        <div class="nd-rd-head">
          <h2 id="nd-rd-title">Race Day</h2>
          <span id="nd-rd-timer" class="nd-rd-timer"></span>
        </div>
        <div id="nd-rd-lanes" class="nd-rd-lanes"></div>
        <div id="nd-rd-hint" class="nd-rd-hint"></div>
        <button type="button" id="nd-rd-big" class="nd-rd-big">Run next heat</button>
        <div class="nd-rd-row">
          <button type="button" id="nd-rd-pause" class="nd-btn-ghost" hidden>Pause racing</button>
          <button type="button" id="nd-rd-rerun" class="nd-btn-ghost">Re-run last heat</button>
          <button type="button" id="nd-rd-screens" class="nd-btn-ghost">Open TV &amp; on-deck screens</button>
        </div>
        <div id="nd-rd-status" class="nd-status nd-status-dark" role="status"></div>
      </section>

      <div class="nd-rd-side">
        <section class="nd-card">
          <h2>On deck</h2>
          <div id="nd-rd-ondeck"></div>
        </section>
        <section class="nd-card">
          <h2>Dens</h2>
          <div id="nd-rd-groups"></div>
          <div id="nd-rd-final" class="nd-rd-final"></div>
        </section>
      </div>

    </div>

    <dialog id="nd-screens">
      <h2>Open a screen</h2>
      <p class="nd-status">Each opens in a new window. Drag it onto the TV or projector, then press F11 for full screen.</p>
      <div class="nd-screen-links">
        <a class="nd-btn nd-btn-primary" target="_blank" href="kiosk.php?page=kiosks/now-racing.kiosk">TV: Now racing</a>
        <a class="nd-btn nd-btn-primary" target="_blank" href="kiosk.php?page=kiosks/ondeck.kiosk">On-deck list</a>
        <a class="nd-btn nd-btn-plain" target="_blank" href="kiosk.php?page=kiosks/standings.kiosk">Standings</a>
      </div>
      <div class="nd-form-buttons">
        <button type="button" class="nd-btn nd-btn-plain" id="nd-screens-close">Close</button>
      </div>
    </dialog>
  </section>

  <section class="nd-panel" id="nd-panel-results" data-tab="results">
    <div id="nd-rs-notice" class="nd-notice" hidden></div>
    <div class="nd-rs-grid">

      <section class="nd-card nd-rs-standings">
        <div class="nd-roster-head">
          <h2>Standings</h2>
          <span id="nd-rs-pill" class="nd-pill"></span>
        </div>
        <div id="nd-rs-dens" class="nd-rs-dens" role="tablist" aria-label="Den"></div>
        <div id="nd-rs-table"></div>
      </section>

      <div class="nd-rd-side">
        <section class="nd-card nd-rs-awards">
          <div class="nd-roster-head">
            <h2>Awards</h2>
            <button type="button" id="nd-rs-screen" class="nd-btn nd-btn-small nd-btn-plain">Open awards screen</button>
          </div>
          <div id="nd-rs-onscreen" class="nd-rs-onscreen"></div>
          <div id="nd-rs-pack" class="nd-rs-pack" hidden></div>
          <div id="nd-rs-awards" class="nd-rs-award-list"></div>
          <div id="nd-rs-status" class="nd-status" role="status"></div>
        </section>

        <section class="nd-card">
          <h2>Export</h2>
          <p class="nd-status">Roster, every heat time, standings and awards.</p>
          <div class="nd-form-buttons">
            <button type="button" id="nd-rs-xlsx" class="nd-btn nd-btn-primary">Download spreadsheet</button>
            <button type="button" id="nd-rs-csv" class="nd-btn nd-btn-plain">Standings as .csv</button>
          </div>
          <a class="nd-linkbtn nd-rs-more" href="export.php" target="_blank">More export choices</a>
          <div id="nd-rs-export-status" class="nd-status" role="status"></div>
        </section>
      </div>

    </div>
  </section>
</main>

<dialog id="nd-settings" aria-labelledby="nd-st-title">
  <div class="nd-st-head">
    <h2 id="nd-st-title">Event settings</h2>
    <button type="button" id="nd-st-close" class="nd-btn nd-btn-small nd-btn-plain">Done</button>
  </div>
  <p class="nd-status">Changes save as you make them.</p>
  <div id="nd-st-notice" class="nd-notice" hidden></div>

  <div class="nd-st-grid">
    <section class="nd-st-section">
      <h3>Track &amp; timer</h3>
      <div class="nd-field">
        <label for="nd-st-lanes">Lanes on the track</label>
        <input id="nd-st-lanes" type="number" min="1" max="12" inputmode="numeric"/>
      </div>
      <div class="nd-field">
        <span class="nd-st-label">Lanes used for racing <small>(tap a lane to skip it)</small></span>
        <div id="nd-st-lane-chips" class="nd-st-chips"></div>
      </div>
      <div id="nd-st-lanes-locked" class="nd-st-locked" hidden></div>
      <div class="nd-st-timer">
        <span id="nd-st-timer-msg"></span>
        <a class="nd-linkbtn" href="timer-test.php" target="_blank">Test the timer</a>
      </div>
      <label class="nd-check"><input type="checkbox" id="nd-st-warn-timer"/>
        Warn on the race screens when the timer isn't connected</label>
    </section>

    <section class="nd-st-section">
      <h3>Rules &amp; scoring</h3>
      <div class="nd-field">
        <label for="nd-st-weight">Car weight limit (oz)</label>
        <input id="nd-st-weight" type="text" inputmode="decimal"/>
      </div>
      <fieldset class="nd-st-radios">
        <legend>Rank cars by</legend>
        <label class="nd-check"><input type="radio" name="nd-st-scoring" value="0"/> Average of all heat times</label>
        <label class="nd-check"><input type="radio" name="nd-st-scoring" value="1"/> Average, dropping the slowest heat</label>
        <label class="nd-check"><input type="radio" name="nd-st-scoring" value="2"/> Single fastest heat</label>
      </fieldset>
      <fieldset class="nd-st-radios">
        <legend>Each heat is scored by</legend>
        <label class="nd-check"><input type="radio" name="nd-st-points" value="0"/> Times from the timer</label>
        <label class="nd-check"><input type="radio" name="nd-st-points" value="1"/> Finish place only (points)</label>
      </fieldset>
      <fieldset class="nd-st-radios" id="nd-st-decimals-set">
        <legend>Show times to</legend>
        <label class="nd-check"><input type="radio" name="nd-st-decimals" value="3"/> 3 decimals (3.215)</label>
        <label class="nd-check"><input type="radio" name="nd-st-decimals" value="4"/> 4 decimals (3.2154)</label>
      </fieldset>
      <p id="nd-st-scoring-note" class="nd-st-note" hidden>
        Racing has started. Changing these re-ranks everyone's standings and trophies.</p>
    </section>

    <section class="nd-st-section">
      <h3>Racers</h3>
      <fieldset class="nd-st-radios">
        <legend>Show names as</legend>
        <label class="nd-check"><input type="radio" name="nd-st-names" value="0"/> First and last name (Sam Smith)</label>
        <label class="nd-check"><input type="radio" name="nd-st-names" value="1"/> First name, last initial (Sam S.)</label>
      </fieldset>
      <fieldset class="nd-st-radios">
        <legend>New car numbers</legend>
        <label class="nd-check"><input type="checkbox" id="nd-st-by-den"/> Each den gets its own hundreds (101&hellip;, 201&hellip;)</label>
        <label class="nd-check"><input type="radio" name="nd-st-from" value="101"/> Start at 101</label>
        <label class="nd-check"><input type="radio" name="nd-st-from" value="1"/> Start at 1</label>
      </fieldset>
      <p class="nd-st-note">Only affects racers added from now on.</p>
    </section>

    <section class="nd-st-section">
      <h3>Trophies</h3>
      <div class="nd-st-pair">
        <div class="nd-field">
          <label for="nd-st-den-trophies">Speed trophies per den</label>
          <input id="nd-st-den-trophies" type="number" min="0" max="10" inputmode="numeric"/>
        </div>
        <div class="nd-field">
          <label for="nd-st-pack-trophies">Whole-pack speed trophies</label>
          <input id="nd-st-pack-trophies" type="number" min="0" max="10" inputmode="numeric"/>
        </div>
      </div>
      <label class="nd-check"><input type="checkbox" id="nd-st-one-trophy"/>
        At most one speed trophy per racer</label>
      <a class="nd-linkbtn" href="awards-editor.php" target="_blank">Add other awards (best design, etc.)</a>
    </section>
  </div>

  <div id="nd-st-status" class="nd-status" role="status"></div>
  <div class="nd-st-more">
    <a class="nd-linkbtn" href="setup.php" target="_blank">Database &amp; event setup</a>
    <a class="nd-linkbtn" href="settings.php" target="_blank">All DerbyNet settings</a>
  </div>
</dialog>

</div>
</body>
</html>
