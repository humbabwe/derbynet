// NutmegDerby: tab switching for the three-step front end.
//
// The current tab is kept in the URL hash (#checkin, #race, #results) so a
// page reload, or a bookmark, comes back to the same tab.

var NutmegDerby = {
  tabs: ['checkin', 'race', 'results'],

  show_tab: function(tab) {
    if (NutmegDerby.tabs.indexOf(tab) < 0) {
      tab = NutmegDerby.tabs[0];
    }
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
  }
};

$(function() {
  $('.nd-tab').on('click', function() {
    NutmegDerby.show_tab($(this).attr('data-tab'));
  });
  $(window).on('hashchange', function() {
    NutmegDerby.show_tab(location.hash.substring(1));
  });
  NutmegDerby.show_tab(location.hash.substring(1));
});
