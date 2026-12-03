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
    case 'settings': location.href = 'settings.php'; break;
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

$(function() {
  CheckIn.init();
  RaceDay.init();
  $('.nd-tab').on('click', function() {
    NutmegDerby.show_tab($(this).attr('data-tab'));
  });
  $(window).on('hashchange', function() {
    NutmegDerby.show_tab(location.hash.substring(1));
  });
  NutmegDerby.show_tab(location.hash.substring(1));
});
