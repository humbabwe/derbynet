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

  locked: function() {
    return CheckIn.data && CheckIn.data['racing-started'];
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

  format_weight: function(w) {
    return (Math.round(w * 100) / 100).toFixed(2) + ' oz';
  },

  // ---- Rendering ----

  render: function() {
    var data = CheckIn.data;
    var locked = CheckIn.locked();

    // Notices
    var notice = $('#nd-ci-notice');
    if (!data['weight-ok']) {
      notice.html('This database needs a quick update before car weights can be saved. '
                  + 'Open <a href="setup.php">Settings</a> and choose &ldquo;Update Schema&rdquo;.')
        .prop('hidden', false);
    } else if (locked) {
      notice.text('Racing has started, so the roster is locked. '
                  + 'Check-In is read-only from here on.').prop('hidden', false);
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

    // Lock the form when racing has started
    $('#nd-ci-form').find('input, select, button').prop('disabled', locked);

    CheckIn.render_pill();
    CheckIn.render_list();
    CheckIn.check_weight();
  },

  render_pill: function() {
    var racers = CheckIn.data.racers;
    var passed = racers.filter(function(r) { return r.passed; }).length;
    var pill = $('#nd-ci-pill');
    if (CheckIn.locked()) {
      pill.text(passed + ' racers checked in · roster locked').addClass('nd-locked');
    } else {
      pill.text(passed + ' of ' + racers.length + ' checked in · late check-in open')
        .removeClass('nd-locked');
    }
  },

  render_list: function() {
    var list = $('#nd-ci-list').empty();
    var racers = CheckIn.data.racers;
    var max = CheckIn.data['max-weight'];
    var search = $.trim($('#nd-ci-search').val()).toLowerCase();
    var locked = CheckIn.locked();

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
        .attr('title', locked ? '' : 'Edit this racer')
        .prop('disabled', locked)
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
      main.on('click', function() { CheckIn.start_edit(r.racerid); });

      $('<button type="button" class="nd-checkin-btn"/>')
        .text(r.passed ? 'Checked in' : 'Check in')
        .toggleClass('nd-on', r.passed)
        .prop('disabled', locked || r.scheduled && r.passed)
        .attr('title', r.scheduled && r.passed ? 'Already in a heat schedule' : '')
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
    if (!r || CheckIn.locked()) {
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
    if (CheckIn.busy || CheckIn.locked()) {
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

    CheckIn.busy = true;
    $('#nd-ci-submit').prop('disabled', true);
    CheckIn.status(editing ? 'Saving…' : 'Adding…');

    // Step 1: create the racer, or update name/den
    var step1;
    if (editing) {
      var changes = {racerid: editing.racerid,
                     firstname: name.first, lastname: name.last};
      if (partitionid != editing.partitionid) {
        changes.partitionid = partitionid;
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
          return Derby.action('racer.pass', {racer: racerid, value: 1});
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
        CheckIn.status(editing ? 'Saved ' + who + '.'
                       : (check_in ? who + ' is added and checked in.' : who + ' is added.'));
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
    btn.prop('disabled', true);
    Derby.action('racer.pass', {racer: r.racerid, value: r.passed ? 0 : 1})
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

$(function() {
  CheckIn.init();
  $('.nd-tab').on('click', function() {
    NutmegDerby.show_tab($(this).attr('data-tab'));
  });
  $(window).on('hashchange', function() {
    NutmegDerby.show_tab(location.hash.substring(1));
  });
  NutmegDerby.show_tab(location.hash.substring(1));
});
