// NutmegDerby front end.
//
// Everything here talks to DerbyNet through action.php (POST, for changes) and
// action.php?query=... (GET, for reading).  No race-engine logic lives here.

var NutmegDerby = {
  tabs: ['checkin', 'race', 'results'],
  current_tab: null,

  show_tab: function(tab) {
    if (NutmegDerby.tabs.indexOf(tab) < 0) {
      tab = NutmegDerby.tabs[0];
    }
    NutmegDerby.current_tab = tab;
    $('.nd-tab').each(function() {
      var on = $(this).attr('data-tab') == tab;
      $(this).toggleClass('nd-active', on).attr('aria-current', on ? 'step' : null);
    });
    $('.nd-panel').each(function() {
      $(this).toggleClass('nd-active', $(this).attr('data-tab') == tab);
    });
    if (location.hash != '#' + tab) {
      history.replaceState(null, '', '#' + tab);
    }
    if (tab == 'checkin') {
      CheckIn.refresh();
    } else if (tab == 'race') {
      RaceDay.refresh();
    } else if (tab == 'results') {
      Results.refresh();
    }
  }
};

// ---------------------------------------------------------------------------
// Talking to DerbyNet.  Both return a jQuery promise that resolves with the
// JSON response on success, and rejects with an error message otherwise.
// ---------------------------------------------------------------------------
var Derby = {
  failure_message: function(data, fallback) {
    if (data && data.outcome && data.outcome.description) {
      return data.outcome.description;
    }
    return fallback;
  },

  handle: function(jq) {
    var d = $.Deferred();
    jq.done(function(data) {
      if (data && data.outcome && data.outcome.summary == 'success') {
        d.resolve(data);
      } else {
        d.reject(Derby.failure_message(data, 'Something went wrong.'));
      }
    }).fail(function(xhr) {
      d.reject(xhr.status == 0 ? 'Can\'t reach the race server.'
               : 'The server had a problem (' + xhr.status + ').');
    });
    return d.promise();
  },

  action: function(name, params) {
    return Derby.handle($.ajax('action.php', {
      type: 'POST',
      data: $.extend({action: name}, params || {}),
      dataType: 'json'
    }));
  },

  // Sends a FormData (used for photo uploads)
  action_form: function(form_data) {
    return Derby.handle($.ajax('action.php', {
      type: 'POST',
      data: form_data,
      processData: false,
      contentType: false,
      dataType: 'json'
    }));
  },

  query: function(name, params) {
    return Derby.handle($.ajax('action.php', {
      type: 'GET',
      data: $.extend({query: name}, params || {}),
      dataType: 'json'
    }));
  }
};

// ---------------------------------------------------------------------------
// Camera: take a picture with a webcam, or fall back to choosing a file.
// Camera.take(title) returns a promise resolving with a Blob.
// ---------------------------------------------------------------------------
var Camera = {
  stream: null,
  deferred: null,

  have_camera: function() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
              window.isSecureContext);
  },

  take: function(title) {
    Camera.deferred = $.Deferred();
    $('#nd-camera-title').text(title);
    $('#nd-camera-msg').text('').removeClass('nd-error');
    if (!Camera.have_camera()) {
      // No camera access (or not on localhost/https): just pick a file.
      $('#nd-camera-input').val('').trigger('click');
      return Camera.deferred.promise();
    }
    $('#nd-camera')[0].showModal();
    Camera.start($('#nd-camera-device').val() || null);
    return Camera.deferred.promise();
  },

  start: function(device_id) {
    Camera.stop_stream();
    $('#nd-camera-snap').prop('disabled', true);
    var video = device_id ? {deviceId: {exact: device_id}}
                          : {width: {ideal: 1280}, height: {ideal: 960}};
    navigator.mediaDevices.getUserMedia({video: video, audio: false})
      .then(function(stream) {
        Camera.stream = stream;
        $('#nd-camera-video')[0].srcObject = stream;
        $('#nd-camera-snap').prop('disabled', false);
        Camera.list_devices();
      })
      .catch(function(err) {
        $('#nd-camera-msg').addClass('nd-error')
          .text('No camera available (' + err.name + '). You can choose a file instead.');
      });
  },

  list_devices: function() {
    navigator.mediaDevices.enumerateDevices().then(function(devices) {
      var cams = devices.filter(function(d) { return d.kind == 'videoinput'; });
      var sel = $('#nd-camera-device');
      if (cams.length < 2) {
        sel.prop('hidden', true);
        return;
      }
      var current = Camera.stream && Camera.stream.getVideoTracks()[0].getSettings().deviceId;
      sel.empty();
      cams.forEach(function(c, i) {
        $('<option/>').val(c.deviceId).text(c.label || ('Camera ' + (i + 1)))
          .prop('selected', c.deviceId == current).appendTo(sel);
      });
      sel.prop('hidden', false);
    });
  },

  snap: function() {
    var video = $('#nd-camera-video')[0];
    if (!video.videoWidth) {
      return;
    }
    var canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(function(blob) {
      Camera.finish(blob);
    }, 'image/jpeg', 0.9);
  },

  finish: function(blob) {
    Camera.close();
    if (Camera.deferred) {
      if (blob) {
        Camera.deferred.resolve(blob);
      } else {
        Camera.deferred.reject();
      }
      Camera.deferred = null;
    }
  },

  stop_stream: function() {
    if (Camera.stream) {
      Camera.stream.getTracks().forEach(function(t) { t.stop(); });
      Camera.stream = null;
    }
  },

  close: function() {
    Camera.stop_stream();
    var dlg = $('#nd-camera')[0];
    if (dlg.open) {
      dlg.close();
    }
  }
};

// ---------------------------------------------------------------------------
// Tab 1: Check-In
// ---------------------------------------------------------------------------
var CheckIn = {
  data: null,         // latest nutmeg.checkin query result
  editing: null,      // racer being edited, or null when adding
  photos: {},         // {head: Blob, car: Blob} waiting to be uploaded
  busy: false,
  refreshing: false,

  STANDARD_DENS: ['Lions', 'Tigers', 'Wolves', 'Bears', 'Webelos', 'Arrow of Light'],

  refresh: function() {
    if (CheckIn.refreshing) {
      return $.Deferred().resolve().promise();
    }
    CheckIn.refreshing = true;
    return Derby.query('nutmeg.checkin')
      .done(function(data) {
        CheckIn.data = data;
        CheckIn.render();
      })
      .fail(function(msg) {
        CheckIn.status(msg, true);
      })
      .always(function() {
        CheckIn.refreshing = false;
      });
  },

  // The "Default" partition is DerbyNet's catch-all; we call it "No den yet".
  den_label: function(name) {
    return (!name || name == 'Default') ? 'No den yet' : name;
  },

  real_dens: function() {
    return (CheckIn.data ? CheckIn.data.dens : []).filter(function(d) {
      return d.name != 'Default';
    });
  },

  // "Lions" -> "Lions’", "Arrow of Light" -> "Arrow of Light’s"
  possessive: function(name) {
    return name + (/s$/i.test(name) ? '’' : '’s');
  },

  den_by_id: function(partitionid) {
    return CheckIn.data.dens.filter(function(d) { return d.partitionid == partitionid; })[0];
  },

  // For a checked-in racer whose den has already started racing without them
  late_note: function(r) {
    if (!r.passed || r.scheduled) return '';
    var den = CheckIn.den_by_id(r.partitionid);
    if (!den || den.heats_run == 0) return '';
    return den.heats_run >= den.heats ? 'missed ' + CheckIn.possessive(den.name) + ' heats'
                                      : 'late — not in heats yet';
  },

  // After checking someone in: if their den is already racing, slot them into
  // the remaining heats.  Resolves with a message for the status line ('' if
  // nothing special happened).
  after_checkin: function(racerid, partitionid, who) {
    var den = CheckIn.data && CheckIn.den_by_id(partitionid);
    if (!den || den.heats_run == 0) {
      return $.Deferred().resolve('').promise();
    }
    if (den.heats_run >= den.heats) {
      return $.Deferred().resolve(den.name + ' already finished racing, so ' + who
                                  + ' missed their den’s heats.').promise();
    }
    if (!CheckIn.data['can-control']) {
      return $.Deferred().resolve(den.name + ' are already racing. The race coordinator can add '
                                  + who + ' to the remaining heats from Race Day.').promise();
    }
    var d = $.Deferred();
    Derby.action('schedule.reschedule', {roundid: den.roundid, racerid: racerid,
                                         'dry-run': 0, trace: 0})
      .done(function() { d.resolve('Added ' + who + ' to the remaining ' + den.name + ' heats.'); })
      .fail(function(msg) {
        d.resolve('Couldn’t add ' + who + ' to the ' + den.name + ' heats (' + msg
                  + '). Try “Add to heats” on Race Day.');
      });
    return d.promise();
  },

  // A racer moved to another den keeps their number with the new den's starting
  // digit in front: #405 moved into Tigers (301...) becomes #3405.
  renumbered: function(carnumber, partitionid, racerid) {
    var den = CheckIn.den_by_id(partitionid);
    if (!den || den.prefix === null) return null;
    var taken = {};
    CheckIn.data.racers.forEach(function(r) {
      if (r.racerid != racerid) taken[r.carnumber] = true;
    });
    var n = parseInt(String(den.prefix) + String(carnumber), 10);
    while (taken[n]) ++n;
    return n;
  },

  format_weight: function(w) {
    return (Math.round(w * 100) / 100).toFixed(2) + ' oz';
  },

  // ---- Rendering ----

  render: function() {
    var data = CheckIn.data;

    // Notices
    var notice = $('#nd-ci-notice');
    if (!data['weight-ok']) {
      notice.html('This database needs a quick update before car weights can be saved. '
                  + 'Open <a href="setup.php">Settings</a> and choose &ldquo;Update Schema&rdquo;.')
        .prop('hidden', false);
    } else {
      notice.prop('hidden', true);
    }

    // Den choices (keep the current selection if possible)
    var sel = $('#nd-ci-den');
    var chosen = sel.val();
    sel.empty();
    $('<option value="">Choose a den&hellip;</option>').appendTo(sel);
    CheckIn.real_dens().forEach(function(d) {
      $('<option/>').val(d.partitionid).text(d.name).appendTo(sel);
    });
    if (data['can-add-den']) {
      $('<option value="new">+ New den&hellip;</option>').appendTo(sel);
    }
    if (chosen && sel.find('option[value="' + chosen + '"]').length) {
      sel.val(chosen);
    }
    $('#nd-ci-standard-dens').prop('hidden',
                                   !data['can-add-den'] || CheckIn.real_dens().length > 0);

    CheckIn.render_pill();
    CheckIn.render_list();
    CheckIn.check_weight();
  },

  render_pill: function() {
    var racers = CheckIn.data.racers;
    var passed = racers.filter(function(r) { return r.passed; }).length;
    var pill = $('#nd-ci-pill');
    pill.text(passed + ' of ' + racers.length + ' checked in');
  },

  render_list: function() {
    var list = $('#nd-ci-list').empty();
    var racers = CheckIn.data.racers;
    var max = CheckIn.data['max-weight'];
    var search = $.trim($('#nd-ci-search').val()).toLowerCase();

    if (racers.length == 0) {
      $('<div class="nd-empty"/>').text('No racers yet. Add the first one on the left.').appendTo(list);
      return;
    }

    var shown = 0;
    racers.forEach(function(r) {
      var name = $.trim(r.firstname + ' ' + r.lastname);
      var den = CheckIn.den_label(r.den);
      if (search) {
        var hay = (name + ' ' + r.carnumber + ' #' + r.carnumber + ' ' + den).toLowerCase();
        if (hay.indexOf(search) < 0) {
          return;
        }
      }
      ++shown;

      var row = $('<div class="nd-racer"/>').attr('data-racerid', r.racerid);

      var main = $('<button type="button" class="nd-racer-main"/>')
        .attr('title', 'Edit this racer')
        .appendTo(row);
      var thumbs = $('<span class="nd-racer-thumbs" aria-hidden="true"/>').appendTo(main);
      [r.headshot, r.carphoto].forEach(function(url) {
        if (url) {
          $('<img class="nd-thumb" alt=""/>').attr('src', url).appendTo(thumbs);
        } else {
          $('<span class="nd-thumb"/>').appendTo(thumbs);
        }
      });
      var text = $('<span/>').appendTo(main);
      $('<span class="nd-racer-name"/>').text('#' + r.carnumber + ' · ' + name).appendTo(text);
      var sub = $('<span class="nd-racer-sub"/>').appendTo(text);
      $('<br/>').insertBefore(sub);
      sub.append(document.createTextNode(den + ' · '));
      if (r.weight === null) {
        $('<span class="nd-unweighed"/>').text('not weighed').appendTo(sub);
      } else if (r.weight > max) {
        $('<span class="nd-over"/>').text(CheckIn.format_weight(r.weight) + ' — over '
                                          + max + ' oz').appendTo(sub);
      } else {
        sub.append(document.createTextNode(CheckIn.format_weight(r.weight)));
      }
      var late = CheckIn.late_note(r);
      if (late) {
        $('<span class="nd-over"/>').text(' · ' + late).appendTo(sub);
      }
      main.on('click', function() { CheckIn.start_edit(r.racerid); });

      $('<button type="button" class="nd-checkin-btn"/>')
        .text(r.passed ? 'Checked in' : 'Check in')
        .toggleClass('nd-on', r.passed)
        .prop('disabled', r.raced && r.passed)
        .attr('title', r.raced && r.passed ? 'Has race times, so stays checked in' : '')
        .on('click', function() { CheckIn.toggle_checkin(r, $(this)); })
        .appendTo(row);

      row.appendTo(list);
    });

    if (shown == 0) {
      $('<div class="nd-empty"/>').text('No racers match “' + search + '”.').appendTo(list);
    }
  },

  status: function(msg, is_error) {
    $('#nd-ci-status').text(msg || '').toggleClass('nd-error', !!is_error);
  },

  check_weight: function() {
    var w = $.trim($('#nd-ci-weight').val());
    var max = CheckIn.data ? CheckIn.data['max-weight'] : 5.0;
    var msg = '';
    if (w !== '') {
      if (isNaN(Number(w))) {
        msg = 'Enter the weight in ounces, like 4.95';
      } else if (Number(w) > max) {
        msg = 'Over the ' + max + ' oz limit. The car needs some weight taken off.';
      }
    }
    $('#nd-ci-weight-warn').text(msg).prop('hidden', !msg);
  },

  // ---- Form: add or edit ----

  set_photo_tile: function(repo, url) {
    var tile = $('.nd-photo-tile[data-repo="' + repo + '"]');
    var img = tile.find('img');
    if (img.attr('data-objurl')) {
      URL.revokeObjectURL(img.attr('data-objurl'));
      img.removeAttr('data-objurl');
    }
    if (url) {
      img.attr('src', url).prop('hidden', false);
      tile.addClass('nd-has-photo');
      tile.find('span').text(repo == 'head' ? 'Racer photo — tap to retake'
                                            : 'Car photo — tap to retake');
    } else {
      img.removeAttr('src').prop('hidden', true);
      tile.removeClass('nd-has-photo');
      tile.find('span').text(repo == 'head' ? 'Photo of racer' : 'Photo of car');
    }
  },

  reset_form: function() {
    CheckIn.editing = null;
    CheckIn.photos = {};
    $('#nd-ci-form')[0].reset();
    $('#nd-ci-form').removeClass('nd-editing');
    $('#nd-ci-form-title').text('Add a racer');
    $('#nd-ci-submit').text('Add & check in');
    $('#nd-ci-cancel').prop('hidden', true);
    $('#nd-ci-checkin-row').prop('hidden', false);
    $('#nd-ci-newden-row').prop('hidden', true);
    CheckIn.set_photo_tile('head', null);
    CheckIn.set_photo_tile('car', null);
    CheckIn.check_weight();
  },

  start_edit: function(racerid) {
    var r = CheckIn.data.racers.filter(function(x) { return x.racerid == racerid; })[0];
    if (!r) {
      return;
    }
    CheckIn.reset_form();
    CheckIn.editing = r;
    $('#nd-ci-form').addClass('nd-editing');
    $('#nd-ci-form-title').text('Edit #' + r.carnumber + ' ' + $.trim(r.firstname + ' ' + r.lastname));
    $('#nd-ci-name').val($.trim(r.firstname + ' ' + r.lastname));
    $('#nd-ci-den').val(r.den == 'Default' ? '' : r.partitionid);
    $('#nd-ci-weight').val(r.weight === null ? '' : r.weight);
    $('#nd-ci-checkin-row').prop('hidden', true);
    $('#nd-ci-submit').text('Save changes');
    $('#nd-ci-cancel').prop('hidden', false);
    CheckIn.set_photo_tile('head', r.headshot);
    CheckIn.set_photo_tile('car', r.carphoto);
    CheckIn.check_weight();
    CheckIn.status('');
    $('#nd-ci-name').focus();
  },

  // "Sam Smith" -> first "Sam", last "Smith"; "Mary Ann Smith" -> "Mary Ann", "Smith"
  split_name: function(full) {
    full = $.trim(full).replace(/\s+/g, ' ');
    var i = full.lastIndexOf(' ');
    if (i < 0) {
      return {first: full, last: ''};
    }
    return {first: full.substring(0, i), last: full.substring(i + 1)};
  },

  upload_photo: function(racerid, repo, blob) {
    var fd = new FormData();
    fd.append('action', 'photo.upload');
    fd.append('repo', repo);
    fd.append('racerid', racerid);
    if (repo == 'head') {
      fd.append('autocrop', '1');
    }
    var ext = blob.type == 'image/png' ? '.png' : '.jpg';
    fd.append('photo', blob, (repo == 'head' ? 'racer-' : 'car-') + racerid + '-'
              + Date.now() + ext);
    return Derby.action_form(fd);
  },

  submit: function() {
    if (CheckIn.busy) {
      return;
    }
    var name = CheckIn.split_name($('#nd-ci-name').val());
    var partitionid = $('#nd-ci-den').val();
    var weight = $.trim($('#nd-ci-weight').val());

    if (!name.first) {
      CheckIn.status('Please type the racer\'s name.', true);
      $('#nd-ci-name').focus();
      return;
    }
    if (!partitionid || partitionid == 'new') {
      CheckIn.status('Please choose a den.', true);
      $('#nd-ci-den').focus();
      return;
    }
    if (weight !== '' && isNaN(Number(weight))) {
      CheckIn.status('Weight should be a number of ounces, like 4.95', true);
      $('#nd-ci-weight').focus();
      return;
    }
    if (weight !== '' && !CheckIn.data['weight-ok']) {
      weight = null;  // Can't save weights until the database is updated
    }

    var editing = CheckIn.editing;
    var check_in = !editing && $('#nd-ci-checkin').prop('checked');
    var photos = CheckIn.photos;
    var problems = [];
    var notes = [];

    CheckIn.busy = true;
    $('#nd-ci-submit').prop('disabled', true);
    CheckIn.status(editing ? 'Saving…' : 'Adding…');

    // Step 1: create the racer, or update name/den
    var step1;
    if (editing) {
      var changes = {racerid: editing.racerid,
                     firstname: name.first, lastname: name.last};
      if (partitionid != editing.partitionid) {
        if (editing.raced) {
          CheckIn.busy = false;
          $('#nd-ci-submit').prop('disabled', false);
          CheckIn.status(name.first + ' already has race times in ' + CheckIn.den_label(editing.den)
                         + ', so they can’t move to another den.', true);
          return;
        }
        changes.partitionid = partitionid;
        var carno = CheckIn.renumbered(editing.carnumber, partitionid, editing.racerid);
        if (carno !== null) {
          changes.carno = carno;
        }
      }
      step1 = Derby.action('racer.edit', changes).then(function() {
        return editing.racerid;
      });
    } else {
      step1 = Derby.action('racer.add', {
        firstname: name.first, lastname: name.last, partitionid: partitionid,
        carno: '', carname: '', note_from: ''
      }).then(function(data) {
        return data['new-row'].racerid;
      });
    }

    step1.then(function(racerid) {
      // Step 2: photos, weight and check-in.  A problem with one of these
      // shouldn't undo the others, so collect problems and keep going.
      var chain = $.Deferred().resolve().promise();
      function then_try(what, fn) {
        chain = chain.then(function() {
          var d = $.Deferred();
          fn().done(function() { d.resolve(); })
              .fail(function(msg) { problems.push(what + ': ' + msg); d.resolve(); });
          return d.promise();
        });
      }
      ['head', 'car'].forEach(function(repo) {
        if (photos[repo]) {
          then_try(repo == 'head' ? 'Racer photo' : 'Car photo', function() {
            return CheckIn.upload_photo(racerid, repo, photos[repo]);
          });
        }
      });
      var old_weight = editing ? (editing.weight === null ? '' : String(editing.weight)) : '';
      if (weight !== null && weight !== old_weight) {
        then_try('Weight', function() {
          return Derby.action('racer.edit', {racerid: racerid, weight: weight});
        });
      }
      if (check_in) {
        then_try('Check-in', function() {
          return Derby.action('racer.pass', {racer: racerid, value: 1}).then(function() {
            return CheckIn.after_checkin(racerid, partitionid,
                                         $.trim(name.first + ' ' + name.last))
              .done(function(msg) { if (msg) notes.push(msg); });
          });
        });
      }
      return chain;
    }).done(function() {
      var who = $.trim(name.first + ' ' + name.last);
      CheckIn.reset_form();
      $('#nd-ci-den').val(partitionid);  // Keep the den: families often come in by den
      if (problems.length) {
        CheckIn.status(who + ' was saved, but: ' + problems.join('; '), true);
      } else {
        CheckIn.status((editing ? 'Saved ' + who + '.'
                        : (check_in ? who + ' is added and checked in.' : who + ' is added.'))
                       + (notes.length ? ' ' + notes.join(' ') : ''));
      }
      $('#nd-ci-name').focus();
    }).fail(function(msg) {
      CheckIn.status(msg, true);
    }).always(function() {
      CheckIn.busy = false;
      $('#nd-ci-submit').prop('disabled', false);
      CheckIn.refresh();
    });
  },

  toggle_checkin: function(r, btn) {
    var who = $.trim(r.firstname + ' ' + r.lastname);
    btn.prop('disabled', true);
    Derby.action('racer.pass', {racer: r.racerid, value: r.passed ? 0 : 1})
      .then(function() {
        if (r.passed) {
          CheckIn.status(who + ' is no longer checked in.');
          return $.Deferred().resolve().promise();
        }
        return CheckIn.after_checkin(r.racerid, r.partitionid, who).done(function(msg) {
          CheckIn.status(who + ' is checked in.' + (msg ? ' ' + msg : ''));
        });
      })
      .fail(function(msg) { CheckIn.status(msg, true); })
      .always(function() { CheckIn.refresh(); });
  },

  add_den: function(name) {
    name = $.trim(name);
    if (!name) {
      return $.Deferred().reject('Type a name for the den.').promise();
    }
    return Derby.action('partition.add', {name: name});
  },

  add_standard_dens: function() {
    var chain = $.Deferred().resolve().promise();
    CheckIn.STANDARD_DENS.forEach(function(name) {
      chain = chain.then(function() {
        var d = $.Deferred();
        // "already exists" is fine
        CheckIn.add_den(name).always(function() { d.resolve(); });
        return d.promise();
      });
    });
    chain.then(function() { CheckIn.refresh(); });
  },

  init: function() {
    $('#nd-ci-form').on('submit', function(e) {
      e.preventDefault();
      CheckIn.submit();
    });
    $('#nd-ci-cancel').on('click', function() {
      CheckIn.reset_form();
      CheckIn.status('');
    });
    $('#nd-ci-checkin').on('change', function() {
      $('#nd-ci-submit').text($(this).prop('checked') ? 'Add & check in' : 'Add racer');
    });
    $('#nd-ci-weight').on('input', CheckIn.check_weight);
    $('#nd-ci-search').on('input', function() {
      if (CheckIn.data) CheckIn.render_list();
    });

    // Dens
    $('#nd-ci-den').on('change', function() {
      var is_new = $(this).val() == 'new';
      $('#nd-ci-newden-row').prop('hidden', !is_new);
      if (is_new) $('#nd-ci-newden').val('').focus();
    });
    $('#nd-ci-newden-add').on('click', function() {
      var name = $('#nd-ci-newden').val();
      CheckIn.add_den(name).done(function(data) {
        $('#nd-ci-newden-row').prop('hidden', true);
        CheckIn.refresh().done(function() {
          $('#nd-ci-den').val(data.partitionid);
        });
      }).fail(function(msg) { CheckIn.status(msg, true); });
    });
    $('#nd-ci-newden').on('keydown', function(e) {
      if (e.key == 'Enter') {
        e.preventDefault();
        $('#nd-ci-newden-add').trigger('click');
      }
    });
    $('#nd-ci-standard-dens').on('click', CheckIn.add_standard_dens);

    // Photos
    $('.nd-photo-tile').on('click', function() {
      var repo = $(this).attr('data-repo');
      Camera.take(repo == 'head' ? 'Photo of racer' : 'Photo of car').done(function(blob) {
        CheckIn.photos[repo] = blob;
        var url = URL.createObjectURL(blob);
        CheckIn.set_photo_tile(repo, url);
        $('.nd-photo-tile[data-repo="' + repo + '"] img').attr('data-objurl', url);
      });
    });
    $('#nd-camera-snap').on('click', Camera.snap);
    $('#nd-camera-close').on('click', function() { Camera.finish(null); });
    $('#nd-camera').on('cancel', function(e) { e.preventDefault(); Camera.finish(null); });
    $('#nd-camera-device').on('change', function() { Camera.start($(this).val()); });
    $('#nd-camera-file').on('click', function() {
      $('#nd-camera-input').val('').trigger('click');
    });
    $('#nd-camera-input').on('change', function() {
      var f = this.files && this.files[0];
      if (f) {
        Camera.finish(f);
      }
    });

    // Keep the roster current when check-in runs on more than one computer
    setInterval(function() {
      if (NutmegDerby.current_tab == 'checkin' && !CheckIn.busy && !document.hidden) {
        CheckIn.refresh();
      }
    }, 10000);
  }
};

// ---------------------------------------------------------------------------
// Tab 2: Race Day
//
// How DerbyNet runs heats: while "racing" mode is on, DerbyNet arms the
// current heat in the timer.  When the timer reports a finish, DerbyNet saves
// the times and arms the next heat on its own, so a gate drop is never lost.
// The big button therefore starts (or resumes) racing for a den, and while
// racing it just shows that the track is ready for the next heat.
// ---------------------------------------------------------------------------
var RaceDay = {
  data: null,
  busy: false,
  refreshing: false,

  TIMER_NOT_CONNECTED: 1,
  TIMER_STAGING: 3,
  TIMER_RUNNING: 4,
  TIMER_UNHEALTHY: 5,

  refresh: function() {
    if (RaceDay.refreshing) {
      return $.Deferred().resolve().promise();
    }
    RaceDay.refreshing = true;
    return Derby.query('nutmeg.race')
      .done(function(data) {
        RaceDay.data = data;
        RaceDay.render();
      })
      .fail(function(msg) { RaceDay.status(msg, true); })
      .always(function() { RaceDay.refreshing = false; });
  },

  status: function(msg, is_error) {
    $('#nd-rd-status').text(msg || '').toggleClass('nd-error', !!is_error);
  },

  group_by_roundid: function(roundid) {
    return RaceDay.data.groups.filter(function(g) { return g.roundid == roundid; })[0];
  },

  // Dens (and the pack final) that can actually race
  racing_groups: function() {
    return RaceDay.data.groups.filter(function(g) { return !g.nodata; });
  },

  dens: function() {
    return RaceDay.racing_groups().filter(function(g) { return !g.aggregate; });
  },

  // The group whose heats should run next, or null
  next_group: function() {
    var groups = RaceDay.racing_groups();
    var cur = RaceDay.data.current;
    if (cur) {
      var g = RaceDay.group_by_roundid(cur.roundid);
      if (g && g.status != 'done' && g.status != 'ready') {
        return g;
      }
    }
    return groups.filter(function(g) {
      return g.status == 'ready' || g.status == 'scheduled';
    })[0] || null;
  },

  // Does the current heat still need to be run?
  current_heat_pending: function() {
    var cur = RaceDay.data.current;
    if (!cur || !cur.lanes.length) return false;
    var g = RaceDay.group_by_roundid(cur.roundid);
    if (!g || g.status == 'done' || g.status == 'ready') return false;
    return cur.lanes.every(function(l) { return l.result === null; });
  },

  // ---- Rendering ----

  render: function() {
    var d = RaceDay.data;
    var cur = d.current;

    // Notices
    var notes = [];
    if (d['lane-count'] == 0) {
      notes.push('The number of lanes isn\'t set yet. Use the gear (top right) to set it.');
    }
    var nodata = d.groups.filter(function(g) { return g.nodata && g.passed > 0; })[0];
    if (nodata) {
      notes.push(nodata.passed + ' checked-in racer' + (nodata.passed == 1 ? ' has' : 's have')
                 + ' no den, so ' + (nodata.passed == 1 ? 'it' : 'they')
                 + ' won\'t race. Give them a den on Check-In.');
    }
    if (!d['can-control']) {
      notes.push('You can watch here, but only the Race Coordinator login can run the race.');
    }
    $('#nd-rd-notice').text(notes.join(' ')).prop('hidden', notes.length == 0);

    // Title and timer
    var showing = cur && RaceDay.group_by_roundid(cur.roundid) &&
                  RaceDay.group_by_roundid(cur.roundid).status != 'done' ? cur : null;
    $('#nd-rd-title').text(showing ? 'Heat ' + showing.heat + ' of ' + showing.heats
                                     + ' · ' + showing.group
                                   : 'Race Day');
    var t = d.timer;
    var bad = t.state == RaceDay.TIMER_NOT_CONNECTED || t.state == RaceDay.TIMER_UNHEALTHY;
    $('#nd-rd-timer').text('Timer: ' + t.message).toggleClass('nd-bad', bad);

    RaceDay.render_lanes(showing);
    RaceDay.render_button();
    RaceDay.render_ondeck(showing);
    RaceDay.render_groups();
    RaceDay.render_final();
  },

  lane_card: function(lane, winner) {
    var card = $('<div class="nd-lane"/>').toggleClass('nd-winner', !!winner);
    $('<div class="nd-lane-label"/>').text('LANE ' + lane.lane).appendTo(card);
    if (lane.carphoto) {
      $('<img class="nd-lane-photo" alt=""/>').attr('src', lane.carphoto).appendTo(card);
    } else {
      $('<div class="nd-lane-photo" aria-hidden="true"/>').appendTo(card);
    }
    $('<div class="nd-lane-name"/>').text('#' + lane.carnumber + ' ' + lane.name).appendTo(card);
    $('<div class="nd-lane-time"/>').text(lane.result === null ? '—' : lane.result).appendTo(card);
    return card;
  },

  render_lanes: function(showing) {
    var d = RaceDay.data;
    var box = $('#nd-rd-lanes').empty();
    var nlanes = Math.max(d['lane-count'], 1);
    box.css('grid-template-columns', 'repeat(' + Math.min(nlanes, 6) + ', minmax(0, 1fr))');

    // While racing, show the cars for the heat that's up.  The last heat's
    // times go in the hint line underneath.
    var lanes = showing ? showing.lanes : [];
    var by_lane = {};
    lanes.forEach(function(l) { by_lane[l.lane] = l; });
    for (var i = 1; i <= nlanes; ++i) {
      if (by_lane[i]) {
        RaceDay.lane_card(by_lane[i], false).appendTo(box);
      } else {
        $('<div class="nd-lane nd-empty-lane"/>')
          .append($('<div class="nd-lane-label"/>').text('LANE ' + i))
          .append($('<div class="nd-lane-photo" aria-hidden="true"/>'))
          .append($('<div class="nd-lane-name"/>').text(showing ? 'Empty' : ''))
          .appendTo(box);
      }
    }

    // Last heat results, fastest first
    var last = d.last;
    var hint = '';
    if (last && last.lanes.some(function(l) { return l.result !== null; })) {
      var done = last.lanes.filter(function(l) { return l.result !== null; });
      done.sort(function(a, b) {
        return (a.place || 99) - (b.place || 99) || (a.time || 99) - (b.time || 99);
      });
      hint = 'Last heat (' + last.group + ' #' + last.heat + '): ' + done.map(function(l, i) {
        return (i + 1) + '. #' + l.carnumber + ' ' + l.result;
      }).join('   ');
    }
    $('#nd-rd-hint').text(hint);
  },

  render_button: function() {
    var d = RaceDay.data;
    var big = $('#nd-rd-big').removeClass('nd-waiting nd-idle');
    var can = d['can-control'];
    var cur = d.current;
    RaceDay.action = null;

    $('#nd-rd-pause').prop('hidden', !d.racing).prop('disabled', !can || RaceDay.busy);
    $('#nd-rd-rerun').prop('disabled', !can || RaceDay.busy || !d.last);

    if (d['lane-count'] == 0) {
      big.text('Set the number of lanes first').addClass('nd-idle');
      RaceDay.action = 'settings';
    } else if (d.racing && cur) {
      var running = d.timer.state == RaceDay.TIMER_RUNNING;
      big.text(running ? 'Heat ' + cur.heat + ' is running…'
                       : 'Heat ' + cur.heat + ' is ready — drop the gate')
        .addClass('nd-waiting');
    } else if (RaceDay.current_heat_pending()) {
      big.text('Run heat ' + cur.heat + ' · ' + cur.group);
      RaceDay.action = 'resume';
    } else {
      var g = RaceDay.next_group();
      if (g) {
        big.text('Start ' + g.name + (g.aggregate ? '' : ' heats') + ' (' + g.passed + ' cars)');
        RaceDay.action = 'start';
        RaceDay.action_group = g;
      } else if (RaceDay.dens().length &&
                 RaceDay.racing_groups().every(function(g) {
                   return g.status == 'done' || g.status == 'waiting';
                 }) && RaceDay.racing_groups().some(function(g) { return g.status == 'done'; })) {
        big.text('All done — see Results').addClass('nd-idle');
        RaceDay.action = 'results';
      } else {
        big.text('Check in at least 2 racers in a den').addClass('nd-idle');
      }
    }
    big.prop('disabled', !RaceDay.action || RaceDay.busy || (!can && RaceDay.action != 'results'));
  },

  deck_car: function(l) {
    var car = $('<div class="nd-deck-car"/>');
    if (l.carphoto) {
      $('<img alt=""/>').attr('src', l.carphoto).appendTo(car);
    } else {
      $('<span class="nd-thumb"/>').appendTo(car);
    }
    $('<span/>').append($('<b/>').text('#' + l.carnumber))
                .append(document.createTextNode('Lane ' + l.lane + ' · ' + l.name))
                .appendTo(car);
    return car;
  },

  render_ondeck: function(showing) {
    var box = $('#nd-rd-ondeck').empty();
    var heats = RaceDay.data.ondeck;
    if (!showing || heats.length == 0) {
      $('<p class="nd-status"/>').text(showing ? 'This is the last heat for ' + showing.group + '.'
                                               : 'Cars for the next heats show here once racing starts.')
        .appendTo(box);
      return;
    }
    heats.forEach(function(h) {
      var div = $('<div class="nd-deck-heat"/>').appendTo(box);
      $('<div class="nd-deck-label"/>').text('HEAT ' + h.heat).appendTo(div);
      var cars = $('<div class="nd-deck-cars"/>').appendTo(div);
      h.lanes.forEach(function(l) { RaceDay.deck_car(l).appendTo(cars); });
    });
  },

  render_groups: function() {
    var box = $('#nd-rd-groups').empty();
    var can = RaceDay.data['can-control'];
    var groups = RaceDay.data.groups.filter(function(g) { return !g.nodata; });
    if (groups.length == 0) {
      $('<p class="nd-status"/>').text('No dens yet. Add racers on Check-In.').appendTo(box);
      return;
    }
    var labels = {waiting: 'Needs 2+ cars', ready: 'Ready', scheduled: 'Heats built',
                  racing: 'Racing', done: 'Done'};
    groups.forEach(function(g) {
      var row = $('<div class="nd-group"/>').appendTo(box);
      var name = $('<div class="nd-group-name"/>').text(g.name).appendTo(row);
      var sub = g.passed + ' car' + (g.passed == 1 ? '' : 's');
      if (g.heats > 0) {
        sub += ' · ' + g.heats_run + ' of ' + g.heats + ' heats run';
      }
      if (g.rebuild) {
        sub += ' · roster changed, heats will be rebuilt';
      }
      if (g.late > 0) {
        sub += ' \u00b7 ' + g.late + ' late car' + (g.late == 1 ? '' : 's') + ' not in heats';
      }
      $('<small/>').text(sub).appendTo(name);
      var status = g.status;
      if (status == 'scheduled' && g.heats_run > 0) {
        status = 'paused';
        labels.paused = 'Paused';
      }
      $('<span class="nd-chip"/>').addClass('nd-chip-' + g.status).text(labels[status]).appendTo(row);
      if (can && g.late > 0) {
        $('<button type="button" class="nd-btn"/>').text('Add to heats')
          .prop('disabled', RaceDay.busy)
          .on('click', function() { RaceDay.add_late(g); })
          .appendTo(row);
      }
      if (can && (g.status == 'ready' || g.status == 'scheduled')) {
        $('<button type="button" class="nd-btn"/>').text(g.heats_run > 0 ? 'Resume' : 'Race')
          .prop('disabled', RaceDay.busy)
          .on('click', function() { RaceDay.start_group(g); })
          .appendTo(row);
      }
    });
  },

  render_final: function() {
    var box = $('#nd-rd-final').empty();
    var dens = RaceDay.dens().filter(function(g) { return g.status != 'waiting'; });
    var has_final = RaceDay.racing_groups().some(function(g) { return g.aggregate; });
    if (has_final || dens.length < 2 || !RaceDay.data['can-control']) {
      return;
    }
    var all_done = dens.every(function(g) { return g.status == 'done'; });
    $('<div class="nd-deck-label"/>').text('PACK FINAL (OPTIONAL)').appendTo(box);
    if (!all_done) {
      $('<p class="nd-status"/>').text('Available when every den has finished racing.').appendTo(box);
      return;
    }
    var row = $('<div class="nd-inline"/>').appendTo(box);
    row.append(document.createTextNode('Top '));
    var n = $('<input type="number" min="1" max="10" value="3" aria-label="Cars per den"/>').appendTo(row);
    row.append(document.createTextNode(' from each den '));
    $('<button type="button" class="nd-btn nd-btn-small nd-btn-primary"/>').text('Create pack final')
      .prop('disabled', RaceDay.busy)
      .on('click', function() { RaceDay.create_final(dens, n.val()); })
      .appendTo(row);
  },

  // ---- Actions ----

  run: function(label, promise_fn) {
    if (RaceDay.busy) return;
    RaceDay.busy = true;
    RaceDay.status(label);
    RaceDay.render_button();
    promise_fn()
      .done(function() { RaceDay.status(''); })
      .fail(function(msg) { RaceDay.status(msg, true); })
      .always(function() {
        RaceDay.busy = false;
        RaceDay.refresh();
      });
  },

  // Build (or rebuild) a group's heats if needed, then start racing it.
  start_group: function(g) {
    RaceDay.run('Getting ' + g.name + ' ready…', function() {
      var chain = $.Deferred().resolve().promise();
      if (g.status == 'ready') {
        if (g.heats > 0) {
          chain = chain.then(function() {
            return Derby.action('schedule.unschedule', {roundid: g.roundid});
          });
        }
        chain = chain.then(function() {
          return Derby.action('schedule.generate', {roundid: g.roundid});
        });
      }
      // A den paused partway picks up at its first heat without results;
      // DerbyNet would otherwise go back to heat 1 and refuse to race it.
      var params = {roundid: g.roundid, now_racing: 1};
      if (g.status == 'scheduled' && g.next_heat > 0) {
        params.heat = g.next_heat;
      }
      return chain.then(function() {
        return Derby.action('heat.select', params);
      });
    });
  },

  // Slot late check-ins into the remaining heats of a den that's partway through
  add_late: function(g) {
    RaceDay.run('Adding late cars to ' + g.name + '\u2026', function() {
      return Derby.action('schedule.reschedule', {roundid: g.roundid, racerid: '',
                                                  'dry-run': 0, trace: 0});
    });
  },

  resume: function() {
    RaceDay.run('Starting…', function() {
      return Derby.action('heat.select', {now_racing: 1});
    });
  },

  pause: function() {
    RaceDay.run('Pausing…', function() {
      return Derby.action('heat.select', {now_racing: 0});
    });
  },

  rerun: function() {
    var last = RaceDay.data.last;
    if (!last) return;
    if (!window.confirm('Re-run ' + last.group + ' heat ' + last.heat
                        + '? Its times will be erased and the same cars race again.')) {
      return;
    }
    RaceDay.run('Setting up the re-run…', function() {
      return Derby.action('heat.rerun', {heat: 'last'});
    });
  },

  create_final: function(dens, top) {
    top = parseInt(top, 10);
    if (!(top >= 1)) {
      RaceDay.status('Choose how many cars from each den.', true);
      return;
    }
    RaceDay.run('Creating the pack final…', function() {
      var params = {roundid: '', classname: 'Pack Final', top: top, bucketed: 1};
      dens.forEach(function(g) { params['classid_' + g.classid] = 1; });
      return Derby.action('roster.new', params);
    });
  },

  big_button: function() {
    switch (RaceDay.action) {
    case 'settings': Settings.open(); break;
    case 'resume': RaceDay.resume(); break;
    case 'start': RaceDay.start_group(RaceDay.action_group); break;
    case 'results': NutmegDerby.show_tab('results'); break;
    }
  },

  init: function() {
    $('#nd-rd-big').on('click', RaceDay.big_button);
    $('#nd-rd-pause').on('click', RaceDay.pause);
    $('#nd-rd-rerun').on('click', RaceDay.rerun);
    $('#nd-rd-screens').on('click', function() { $('#nd-screens')[0].showModal(); });
    $('#nd-screens-close').on('click', function() { $('#nd-screens')[0].close(); });

    // Times arrive from the timer, so keep this tab fresh while it's showing.
    setInterval(function() {
      if (NutmegDerby.current_tab == 'race' && !RaceDay.busy && !document.hidden) {
        RaceDay.refresh();
      }
    }, 1500);
  }
};

// ---------------------------------------------------------------------------
// Tab 3: Results
//
// Standings and awards come from DerbyNet (query nutmeg.results).  The awards
// screen is DerbyNet's award-presentations kiosk; award.present tells it which
// award to show and whether the winner is revealed yet.
// ---------------------------------------------------------------------------
var Results = {
  data: null,
  den: null,          // classid of the den whose standings are showing
  busy: false,
  refreshing: false,

  refresh: function() {
    if (Results.refreshing) {
      return $.Deferred().resolve().promise();
    }
    Results.refreshing = true;
    return Derby.query('nutmeg.results')
      .done(function(data) {
        Results.data = data;
        Results.render();
      })
      .fail(function(msg) { Results.status(msg, true); })
      .always(function() { Results.refreshing = false; });
  },

  status: function(msg, is_error) {
    $('#nd-rs-status').text(msg || '').toggleClass('nd-error', !!is_error);
  },

  group_by_classid: function(classid) {
    return Results.data.groups.filter(function(g) { return g.classid == classid; })[0];
  },

  // Times with the event's decimals (3.230, not 3.23); points and places as-is
  fmt: function(v) {
    if (v === null || v === undefined) return '';
    return (typeof v == 'number' && !Results.data['use-points'])
      ? v.toFixed(Results.data.decimals) : String(v);
  },

  // A den is settled when it's finished, or never had enough cars to race
  settled: function(g) {
    return g.status == 'done' || (!g.aggregate && g.heats == 0 && g.passed < 2);
  },

  // DerbyNet works out trophies from whatever has run so far.  Only put an award
  // on screen once its den is done (whole-pack awards: once every den is done).
  award_final: function(a) {
    var groups = Results.data.groups;
    if (a.classid == 0) {
      var dens = groups.filter(function(g) { return !g.aggregate; });
      return dens.every(Results.settled) && dens.some(function(g) { return g.status == 'done'; });
    }
    var g = Results.group_by_classid(a.classid);
    return !!g && g.status == 'done';
  },

  // ---- Rendering ----

  render: function() {
    var d = Results.data;
    var done = d.groups.filter(function(g) { return g.status == 'done'; }).length;
    $('#nd-rs-pill').text(d.groups.length ? done + ' of ' + d.groups.length + ' finished' : '');

    var racing = d.groups.filter(function(g) { return g.status == 'racing'; });
    var note = racing.length
      ? 'Still racing: ' + racing.map(function(g) { return g.name; }).join(', ')
        + '. Their standings can still change, so their trophies can go on the awards screen'
        + ' once they finish.'
      : '';
    $('#nd-rs-notice').text(note).prop('hidden', !note);

    Results.render_den_chips();
    Results.render_table();
    Results.render_awards();
  },

  // Pick a sensible den to show: the one racing now, else the last one with results
  default_den: function() {
    var groups = Results.data.groups;
    var g = groups.filter(function(g) { return g.status == 'racing'; })[0];
    if (!g) {
      var with_results = groups.filter(function(g) { return g.standings.length > 0; });
      g = with_results[with_results.length - 1];
    }
    return (g || groups[0] || {}).classid || null;
  },

  render_den_chips: function() {
    var box = $('#nd-rs-dens').empty();
    var groups = Results.data.groups;
    if (Results.den === null || !Results.group_by_classid(Results.den)) {
      Results.den = Results.default_den();
    }
    groups.forEach(function(g) {
      $('<button type="button" class="nd-rs-den" role="tab"/>')
        .text(g.name)
        .toggleClass('nd-active', g.classid == Results.den)
        .toggleClass('nd-rs-den-done', g.status == 'done')
        .attr('aria-selected', g.classid == Results.den ? 'true' : 'false')
        .on('click', function() {
          Results.den = g.classid;
          Results.render_den_chips();
          Results.render_table();
        })
        .appendTo(box);
    });
  },

  render_table: function() {
    var box = $('#nd-rs-table').empty();
    var g = Results.den !== null && Results.group_by_classid(Results.den);
    if (!g) {
      $('<p class="nd-empty"/>').text('No dens yet. Add racers on Check-In.').appendTo(box);
      return;
    }
    var line = g.status == 'done' ? 'Final — all ' + g.heats + ' heats run'
             : g.status == 'racing' ? 'So far — ' + g.heats_run + ' of ' + g.heats + ' heats run'
             : 'Hasn’t raced yet';
    $('<p class="nd-rs-line"/>').text(line).toggleClass('nd-rs-final', g.status == 'done').appendTo(box);
    if (g.standings.length == 0) {
      return;
    }

    var pts = Results.data['use-points'];
    var table = $('<table class="nd-rs-table"/>').appendTo(box);
    $('<thead/>').append($('<tr/>')
      .append($('<th/>').text('Place'))
      .append($('<th/>').text('Car'))
      .append($('<th/>').text('Racer'))
      .append($('<th class="nd-num"/>').text(pts ? 'Points' : 'Avg time'))
      .append($('<th class="nd-num"/>').text(pts ? 'Best finish' : 'Best'))
      .append($('<th class="nd-num"/>').text('Heats')))
      .appendTo(table);
    var body = $('<tbody/>').appendTo(table);
    g.standings.forEach(function(s) {
      var p = parseInt(String(s.place).replace('T', ''), 10);
      var row = $('<tr/>').appendTo(body);
      if (p <= 3) row.addClass('nd-rs-top nd-rs-p' + p);
      $('<td class="nd-rs-place"/>').text(String(s.place).charAt(0) == 'T'
                                          ? 'Tie ' + p : p).appendTo(row);
      var car = $('<td class="nd-rs-car"/>').appendTo(row);
      if (s.carphoto) {
        $('<img alt=""/>').attr('src', s.carphoto).appendTo(car);
      } else {
        $('<span class="nd-thumb"/>').appendTo(car);
      }
      car.append($('<b/>').text('#' + s.carnumber));
      $('<td/>').text(s.name).appendTo(row);
      $('<td class="nd-num"/>').text(Results.fmt(s.score)).appendTo(row);
      $('<td class="nd-num"/>').text(Results.fmt(s.best)).appendTo(row);
      $('<td class="nd-num"/>').text(s.heats).appendTo(row);
    });
  },

  award_by_key: function(key) {
    return Results.data.awards.filter(function(a) { return a.key == key; })[0];
  },

  // Ceremony order: den by den in racing order, whole-pack trophies last.
  // Within each, other awards (best design, etc.) first, then speed trophies
  // counting up to the fastest: 3rd, 2nd, Fastest.
  ordered_awards: function() {
    var groups = Results.data.groups;
    var group_pos = function(a) {
      if (a.classid == 0) return groups.length + 1;
      for (var i = 0; i < groups.length; ++i) {
        if (groups[i].classid == a.classid) return i;
      }
      return groups.length;
    };
    var list = Results.data.awards.map(function(a, i) { return {a: a, i: i}; });
    list.sort(function(x, y) {
      return (group_pos(x.a) - group_pos(y.a))
        || ((x.a.place === null ? 0 : 1) - (y.a.place === null ? 0 : 1))
        || ((y.a.place || 0) - (x.a.place || 0))
        || (x.i - y.i);
    });
    return list.map(function(x) { return x.a; });
  },

  // The award after the current one that has a winner
  next_award: function() {
    var awards = Results.ordered_awards().filter(function(a) {
      return a.recipient && Results.award_final(a);
    });
    var key = Results.data['current-award'].key;
    for (var i = 0; i < awards.length; ++i) {
      if (awards[i].key == key) return awards[i + 1] || null;
    }
    return awards[0] || null;
  },

  render_awards: function() {
    var d = Results.data;
    var can = d['can-present'];
    var cur = d['current-award'];
    var on = cur.key ? Results.award_by_key(cur.key) : null;

    // What's on the awards screen now, with the one button that moves it along
    var box = $('#nd-rs-onscreen').empty();
    var next = Results.next_award();
    if (on) {
      $('<div class="nd-deck-label"/>').text('ON THE AWARDS SCREEN').appendTo(box);
      $('<div class="nd-rs-on-name"/>').text(on.name).appendTo(box);
      $('<div class="nd-rs-on-who"/>')
        .text(cur.reveal ? '#' + on.carnumber + ' ' + on.recipient + ' — showing'
                         : 'Winner hidden (#' + on.carnumber + ' ' + on.recipient + ')')
        .appendTo(box);
    } else {
      $('<div class="nd-rs-on-who"/>')
        .text(d.awards.length ? 'Nothing on the awards screen yet.'
                              : 'Trophies show up here as each den finishes racing.')
        .appendTo(box);
    }
    if (can) {
      var row = $('<div class="nd-form-buttons"/>').appendTo(box);
      if (on && !cur.reveal) {
        $('<button type="button" class="nd-btn nd-btn-primary nd-rs-go"/>').text('Reveal winner')
          .on('click', function() { Results.reveal(); }).appendTo(row);
      } else if (next) {
        $('<button type="button" class="nd-btn nd-btn-primary nd-rs-go"/>')
          .text((on ? 'Next: ' : 'Start with: ') + next.name)
          .on('click', function() { Results.present(next.key); }).appendTo(row);
      }
      if (on) {
        $('<button type="button" class="nd-btn nd-btn-plain"/>').text('Clear screen')
          .on('click', function() { Results.present(''); }).appendTo(row);
      }
      row.find('button').prop('disabled', Results.busy);
    }

    Results.render_pack_choice();

    // The full list, grouped by den
    var list = $('#nd-rs-awards').empty();
    var last_classid = null;
    Results.ordered_awards().forEach(function(a) {
      if (a.classid !== last_classid) {
        last_classid = a.classid;
        var g = Results.group_by_classid(a.classid);
        $('<div class="nd-deck-label nd-rs-award-group"/>')
          .text(a.classid == 0 ? 'WHOLE PACK' : (g ? g.name : 'OTHER').toUpperCase())
          .appendTo(list);
      }
      var is_final = Results.award_final(a);
      var row = $('<div class="nd-rs-award"/>').toggleClass('nd-active', a.key == cur.key)
        .toggleClass('nd-rs-not-final', !is_final)
        .appendTo(list);
      var text = $('<div class="nd-rs-award-text"/>').appendTo(row);
      $('<b/>').text(a.name).appendTo(text);
      $('<small/>').text(!a.recipient ? 'No winner picked yet'
                         : '#' + a.carnumber + ' ' + a.recipient
                           + (is_final ? '' : a.classid == 0 ? ' · for now — waits for every den'
                                                             : ' · for now — still racing'))
        .appendTo(text);
      if (can && a.recipient) {
        $('<button type="button" class="nd-btn nd-btn-small"/>')
          .text(a.key == cur.key ? 'On screen' : (is_final ? 'Show' : 'After racing'))
          .prop('disabled', Results.busy || a.key == cur.key || !is_final)
          .on('click', function() { Results.present(a.key); })
          .appendTo(row);
      }
    });
    var pack_from = d['pack-calc'] ? Results.group_by_classid(d['pack-calc']) : null;
    if (pack_from && pack_from.standings.length == 0) {
      $('<p class="nd-status"/>').text('Whole-pack trophies show up here once the '
                                       + pack_from.name + ' has raced.').appendTo(list);
    }
    if (!can && d.awards.length) {
      $('<p class="nd-status"/>').text('Only the Race Coordinator login can put awards on the screen.')
        .appendTo(list);
    }
  },

  // With a pack final, DerbyNet can base the whole-pack trophies on the final
  // instead of on every den's times combined.
  render_pack_choice: function() {
    var box = $('#nd-rs-pack').empty();
    var finals = Results.data.groups.filter(function(g) { return g.aggregate; });
    if (finals.length == 0 || !Results.data['can-present']) {
      box.prop('hidden', true);
      return;
    }
    box.prop('hidden', false);
    $('<div class="nd-deck-label"/>').text('WHOLE-PACK TROPHIES COME FROM').appendTo(box);
    var choices = finals.map(function(g) { return {value: g.classid, label: g.name + ' results'}; });
    choices.push({value: 0, label: 'Every den’s times, combined'});
    choices.forEach(function(c) {
      $('<label class="nd-check"/>')
        .append($('<input type="radio" name="nd-rs-pack"/>')
                .prop('checked', Results.data['pack-calc'] == c.value)
                .prop('disabled', Results.busy)
                .on('change', function() { Results.set_pack_calc(c.value); }))
        .append(document.createTextNode(' ' + c.label))
        .appendTo(box);
    });
  },

  // ---- Actions ----

  run: function(label, promise_fn) {
    if (Results.busy) return;
    Results.busy = true;
    Results.status(label);
    promise_fn()
      .done(function() { Results.status(''); })
      .fail(function(msg) { Results.status(msg, true); })
      .always(function() {
        Results.busy = false;
        Results.refresh();
      });
  },

  // Put an award on the awards screen with the winner hidden ('' clears it)
  present: function(key) {
    Results.run(key ? 'Putting it on the screen…' : 'Clearing the screen…', function() {
      return Derby.action('award.present', {key: key, reveal: 0});
    });
  },

  reveal: function() {
    Results.run('Revealing…', function() {
      return Derby.action('award.present', {reveal: 1});
    });
  },

  set_pack_calc: function(value) {
    Results.run('Updating the pack trophies…', function() {
      return Derby.action('award.calc-rule', {'full-field-calc': value});
    });
  },

  // ---- Export ----

  export_status: function(msg, is_error) {
    $('#nd-rs-export-status').text(msg || '').toggleClass('nd-error', !!is_error);
  },

  today: function() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2)
           + '-' + ('0' + d.getDate()).slice(-2);
  },

  // The same workbook as DerbyNet's Export page: Roster, Results, Standings, Awards
  download_xlsx: function() {
    Results.export_status('Building the spreadsheet…');
    var have_xlsx = window.XLSX ? $.Deferred().resolve().promise()
                                : $.ajax({url: 'js/xlsx.full.min.js', dataType: 'script', cache: true});
    $.when(have_xlsx, $.ajax('export-json.php', {dataType: 'json'}))
      .done(function(_, sheets) {
        sheets = sheets[0];
        var wb = XLSX.utils.book_new();
        sheets.forEach(function(sh) {
          // Numbers come back as strings; make them real numbers for sorting and math
          var rows = sh[1].map(function(row) {
            return row.map(function(v) {
              return (typeof v == 'string' && v !== '' && !isNaN(Number(v))) ? Number(v) : v;
            });
          });
          XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows),
                                       sh[0].replace(/[:\\\/?*\[\]]/g, '-').substring(0, 31));
        });
        XLSX.writeFile(wb, 'NutmegDerby-' + Results.today() + '.xlsx');
        Results.export_status('Saved to your Downloads folder.');
      })
      .fail(function() {
        Results.export_status('Couldn’t build the spreadsheet. Try “More export choices”.', true);
      });
  },

  // Every den's standings in one simple .csv, as shown on this tab
  download_csv: function() {
    if (!Results.data) return;
    var pts = Results.data['use-points'];
    var rows = [['Den', 'Place', 'Car', 'Racer', pts ? 'Points' : 'Avg time',
                 pts ? 'Best finish' : 'Best', 'Heats', 'Final?']];
    Results.data.groups.forEach(function(g) {
      g.standings.forEach(function(s) {
        rows.push([g.name, s.place, s.carnumber, s.name, Results.fmt(s.score),
                   Results.fmt(s.best), s.heats,
                   g.status == 'done' ? 'Yes' : 'No']);
      });
    });
    if (rows.length == 1) {
      Results.export_status('No race results yet.', true);
      return;
    }
    var csv = rows.map(function(r) {
      return r.map(function(v) {
        v = String(v === null ? '' : v);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\r\n');
    var url = URL.createObjectURL(new Blob(['﻿' + csv], {type: 'text/csv'}));
    $('<a/>').attr({href: url, download: 'NutmegDerby-standings-' + Results.today() + '.csv'})
      .appendTo('body')[0].click();
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
    Results.export_status('Saved to your Downloads folder.');
  },

  init: function() {
    $('#nd-rs-screen').on('click', function() {
      window.open('kiosk.php?page=kiosks/award-presentations.kiosk', 'nd-awards');
    });
    $('#nd-rs-xlsx').on('click', Results.download_xlsx);
    $('#nd-rs-csv').on('click', Results.download_csv);

    // Another computer may be presenting, or results may still be coming in
    setInterval(function() {
      if (NutmegDerby.current_tab == 'results' && !Results.busy && !document.hidden) {
        Results.refresh();
      }
    }, 4000);
  }
};

// ---------------------------------------------------------------------------
// Settings (the gear): the handful of DerbyNet settings a pack actually needs,
// plus NutmegDerby's own weight limit.  Each change saves right away through
// DerbyNet's settings.write (or nutmeg.settings for the weight limit), one at
// a time, so two quick changes can't trip over each other.
// ---------------------------------------------------------------------------
var Settings = {
  data: null,
  chain: null,        // saves run one after another
  pending: 0,

  open: function() {
    $('#nd-settings')[0].showModal();
    Settings.status('');
    Settings.refresh();
  },

  close: function() {
    var dlg = $('#nd-settings')[0];
    if (dlg.open) dlg.close();
    // Lane count, weight limit, scoring etc. show up on every tab
    NutmegDerby.show_tab(NutmegDerby.current_tab);
  },

  refresh: function() {
    return Derby.query('nutmeg.settings')
      .done(function(data) {
        Settings.data = data;
        Settings.render();
      })
      .fail(function(msg) { Settings.status(msg, true); });
  },

  status: function(msg, is_error) {
    $('#nd-st-status').text(msg || '').toggleClass('nd-error', !!is_error);
  },

  // ---- Rendering ----

  render: function() {
    var d = Settings.data;
    var s = d.settings;
    var can = d['can-setup'];

    var notes = [];
    if (!d['schema-ok']) {
      notes.push('This database needs a quick update. Open “Database & event setup” below'
                 + ' and choose “Update Schema”.');
    }
    if (!can) {
      notes.push('You can look, but only the Race Coordinator login can change settings.');
    }
    $('#nd-st-notice').text(notes.join(' ')).prop('hidden', notes.length == 0);

    // Track & timer
    $('#nd-st-lanes').val(s.lanes || '');
    Settings.render_lane_chips();
    var locked = d['schedules-exist'];
    $('#nd-st-lanes').prop('disabled', !can || locked);
    Settings.render_locked();
    var t = d.timer;
    var bad = t.state == RaceDay.TIMER_NOT_CONNECTED || t.state == RaceDay.TIMER_UNHEALTHY;
    $('#nd-st-timer-msg').text('Timer' + (t.name ? ' (' + t.name + ')' : '') + ': ' + t.message)
      .toggleClass('nd-bad', bad);
    $('#nd-st-warn-timer').prop('checked', s['warn-no-timer']);

    // Rules & scoring
    if (!$('#nd-st-weight').is(':focus')) {
      $('#nd-st-weight').val(s['max-weight']);
    }
    Settings.set_radio('nd-st-scoring', s.scoring);
    Settings.set_radio('nd-st-points', s['use-points'] ? 1 : 0);
    Settings.set_radio('nd-st-decimals', s.decimals);
    $('#nd-st-scoring-note').prop('hidden', !d['results-exist']);

    // Racers
    Settings.set_radio('nd-st-names', s['name-style']);
    $('#nd-st-by-den').prop('checked', s['number-by-den']);
    Settings.set_radio('nd-st-from', s['number-from']);

    // Trophies
    $('#nd-st-den-trophies').val(s['den-trophies']);
    $('#nd-st-pack-trophies').val(s['pack-trophies']);
    $('#nd-st-one-trophy').prop('checked', s['one-trophy-per']);

    // Everything but the lane setup follows the login's permission
    $('#nd-settings .nd-st-section input').not('#nd-st-lanes').prop('disabled', !can);
    // Times aren't shown when racing by points
    $('#nd-st-decimals-set input').prop('disabled', !can || s['use-points']);
    $('#nd-st-decimals-set').toggleClass('nd-st-dim', s['use-points']);
  },

  // Why the lanes are locked, and a button to clear heats that haven't started.
  // Dens partway through can't be cleared without erasing their times.
  render_locked: function() {
    var d = Settings.data;
    var box = $('#nd-st-lanes-locked').empty().prop('hidden', !d['schedules-exist']);
    if (!d['schedules-exist']) return;
    var clearable = d.unraced.filter(function(u) { return u.heats_run == 0; });
    var partway = d.unraced.filter(function(u) { return u.heats_run > 0; });

    $('<p class="nd-st-note"/>')
      .text('Lanes can’t change while heats are built but not run:').appendTo(box);
    var list = $('<ul/>').appendTo(box);
    d.unraced.forEach(function(u) {
      $('<li/>').text(u.name + ' — ' + (u.heats_run == 0
          ? u.heats + ' heat' + (u.heats == 1 ? '' : 's') + ' built, none run yet'
          : u.heats_run + ' of ' + u.heats + ' heats run; finish its heats first'))
        .appendTo(list);
    });
    if (clearable.length && d['can-control']) {
      $('<button type="button" class="nd-btn nd-btn-small"/>')
        .text('Clear heats not yet run (' + clearable.map(function(u) { return u.name; }).join(', ')
              + ')')
        .on('click', function() { Settings.clear_heats(clearable); })
        .appendTo(box);
      $('<p class="nd-st-note"/>')
        .text('Nothing is lost: the racers stay checked in, and Race Day builds new heats'
              + ' when that den starts.')
        .appendTo(box);
    } else if (clearable.length) {
      $('<p class="nd-st-note"/>')
        .text('Only the Race Coordinator login can clear heats.').appendTo(box);
    }
  },

  clear_heats: function(rounds) {
    var names = rounds.map(function(u) { return u.name; }).join(', ');
    if (!window.confirm('Clear the heats built for ' + names + '? None have been run, so no'
                        + ' times are lost. New heats get built when each den starts racing.')) {
      return;
    }
    // Re-check right before clearing: a heat may have run since the panel loaded,
    // and clearing a den with times would erase them.
    Settings.save('Clearing heats', function() {
      return Derby.query('nutmeg.settings').then(function(fresh) {
        var still_unrun = {};
        fresh.unraced.forEach(function(u) {
          if (u.heats_run == 0) still_unrun[u.roundid] = true;
        });
        var chain = $.Deferred().resolve().promise();
        rounds.forEach(function(u) {
          if (!still_unrun[u.roundid]) return;
          chain = chain.then(function() {
            return Derby.action('schedule.unschedule', {roundid: u.roundid});
          });
        });
        return chain;
      });
    });
  },

  set_radio: function(name, value) {
    $('input[name="' + name + '"]').each(function() {
      $(this).prop('checked', $(this).val() == String(value));
    });
  },

  render_lane_chips: function() {
    var d = Settings.data;
    var s = d.settings;
    var box = $('#nd-st-lane-chips').empty();
    if (!s.lanes) {
      $('<span class="nd-st-note"/>').text('Set the number of lanes first.').appendTo(box);
      return;
    }
    var can = d['can-setup'] && !d['schedules-exist'];
    for (var lane = 1; lane <= s.lanes; ++lane) {
      var off = s['unused-lanes'].indexOf(lane) >= 0;
      $('<button type="button" class="nd-st-lane"/>')
        .text(lane)
        .toggleClass('nd-off', off)
        .attr('aria-pressed', off ? 'false' : 'true')
        .attr('title', off ? 'Lane ' + lane + ' is skipped — tap to race on it'
                           : 'Lane ' + lane + ' is used — tap to skip it')
        .attr('data-lane', lane)
        .prop('disabled', !can)
        .on('click', function() { Settings.toggle_lane(parseInt($(this).attr('data-lane'), 10)); })
        .appendTo(box);
    }
  },

  // ---- Saving ----

  // Queue a save.  fn returns a promise; label describes it for errors.
  save: function(label, fn) {
    if (!Settings.chain) {
      Settings.chain = $.Deferred().resolve().promise();
    }
    ++Settings.pending;
    Settings.status('Saving…');
    var failed = null;
    Settings.chain = Settings.chain.then(function() {
      var d = $.Deferred();
      fn().fail(function(msg) { failed = label + ': ' + msg; })
          .always(function() { d.resolve(); });
      return d.promise();
    }).then(function() {
      --Settings.pending;
      if (failed) {
        Settings.status(failed, true);
      } else if (Settings.pending == 0) {
        Settings.status('Saved.');
      }
      if (Settings.pending == 0) {
        Settings.refresh();  // not returned: a failed refresh mustn't block later saves
      }
    });
  },

  // DerbyNet's settings.write.  Checkboxes follow its convention: send
  // "name-checkbox", plus "name" only when it's on.
  write: function(label, params, checkboxes) {
    var p = $.extend({}, params);
    $.each(checkboxes || {}, function(name, on) {
      p[name + '-checkbox'] = 1;
      if (on) p[name] = 1;
    });
    Settings.save(label, function() { return Derby.action('settings.write', p); });
  },

  lane_mask: function(unused) {
    var mask = 0;
    unused.forEach(function(lane) { mask |= 1 << (lane - 1); });
    return mask;
  },

  set_lanes: function() {
    var input = $('#nd-st-lanes');
    var n = parseInt(input.val(), 10);
    if (!(n >= 1 && n <= 12) || String(n) != $.trim(input.val())) {
      Settings.status('Lanes should be a whole number from 1 to 12.', true);
      input.val(Settings.data.settings.lanes || '');
      return;
    }
    if (n == Settings.data.settings.lanes) return;
    // Forget skipped lanes that no longer exist
    var unused = Settings.data.settings['unused-lanes'].filter(function(l) { return l <= n; });
    Settings.write('Lanes', {'n-lanes': n, 'unused-lane-mask': Settings.lane_mask(unused)});
  },

  toggle_lane: function(lane) {
    var s = Settings.data.settings;
    var unused = s['unused-lanes'].slice();
    var i = unused.indexOf(lane);
    if (i >= 0) {
      unused.splice(i, 1);
    } else {
      if (s.lanes - unused.length <= 1) {
        Settings.status('At least one lane has to be used for racing.', true);
        return;
      }
      unused.push(lane);
    }
    // Show it right away; the refresh after saving confirms it
    s['unused-lanes'] = unused;
    Settings.render_lane_chips();
    Settings.write('Lanes used', {'unused-lane-mask': Settings.lane_mask(unused)});
  },

  set_weight: function() {
    var input = $('#nd-st-weight');
    var w = $.trim(input.val());
    if (w === '' || isNaN(Number(w)) || Number(w) <= 0 || Number(w) > 20) {
      Settings.status('The weight limit should be a number of ounces, like 5.', true);
      input.val(Settings.data.settings['max-weight']);
      return;
    }
    if (Number(w) == Settings.data.settings['max-weight']) return;
    Settings.save('Weight limit', function() {
      return Derby.action('nutmeg.settings', {'max-weight': w});
    });
  },

  set_trophies: function(input, key, label) {
    var n = parseInt(input.val(), 10);
    if (!(n >= 0 && n <= 10) || String(n) != $.trim(input.val())) {
      Settings.status(label + ' should be a whole number from 0 to 10.', true);
      Settings.render();
      return;
    }
    var p = {};
    p[key] = n;
    Settings.write(label, p);
  },

  set_numbering: function() {
    var by_den = $('#nd-st-by-den').prop('checked');
    var from = $('input[name="nd-st-from"]:checked').val() || '101';
    Settings.write('Car numbers', {'car-numbering': (by_den ? '100' : '0') + '+' + from});
  },

  init: function() {
    $('#nd-gear').on('click', Settings.open);
    $('#nd-st-close').on('click', Settings.close);
    $('#nd-settings').on('cancel', function(e) { e.preventDefault(); Settings.close(); });

    $('#nd-st-lanes').on('change', Settings.set_lanes);
    $('#nd-st-warn-timer').on('change', function() {
      Settings.write('Timer warning', {}, {'warn-no-timer': $(this).prop('checked')});
    });

    $('#nd-st-weight').on('change', Settings.set_weight);
    $('input[name="nd-st-scoring"]').on('change', function() {
      Settings.write('Ranking', {scoring: $(this).val()});
    });
    $('input[name="nd-st-points"]').on('change', function() {
      Settings.write('Scoring', {}, {'use-points': $(this).val() == '1'});
    });
    $('input[name="nd-st-decimals"]').on('change', function() {
      Settings.write('Time digits',
                     {'finish-formatting': $(this).val() == '4' ? '%6.4f' : '%5.3f'});
    });

    $('input[name="nd-st-names"]').on('change', function() {
      Settings.write('Names', {'name-style': $(this).val()});
    });
    $('#nd-st-by-den, input[name="nd-st-from"]').on('change', Settings.set_numbering);

    $('#nd-st-den-trophies').on('change', function() {
      Settings.set_trophies($(this), 'n-den-trophies', 'Trophies per den');
    });
    $('#nd-st-pack-trophies').on('change', function() {
      Settings.set_trophies($(this), 'n-pack-trophies', 'Whole-pack trophies');
    });
    $('#nd-st-one-trophy').on('change', function() {
      Settings.write('One trophy per racer', {}, {'one-trophy-per': $(this).prop('checked')});
    });
  }
};

$(function() {
  CheckIn.init();
  RaceDay.init();
  Results.init();
  Settings.init();
  $('.nd-tab').on('click', function() {
    NutmegDerby.show_tab($(this).attr('data-tab'));
  });
  $(window).on('hashchange', function() {
    NutmegDerby.show_tab(location.hash.substring(1));
  });
  NutmegDerby.show_tab(location.hash.substring(1));
});
