<?php
// NutmegDerby: run it on this computer to try it out (Windows, Linux or Mac).
//
//   php nutmeg-try.php          start NutmegDerby at http://localhost:8000/nutmeg.php
//   php nutmeg-try.php --reset  throw away the practice database and start fresh
//
// On Windows, double-click nutmeg-try.bat instead (it runs this).
//
// Everything it makes (settings and the practice database) lives in a
// "nutmeg-try" folder in your home folder, apart from the code.

$here = __DIR__;
$port = 8000;
$url = "http://localhost:$port";
$windows = PHP_OS_FAMILY == 'Windows';

function say($s) { echo $s, PHP_EOL; }
function quit($s) { say($s); exit(1); }

// ---- PHP extensions ----
// A PHP downloaded for Windows comes with no php.ini, so nothing is switched
// on.  Switch on what DerbyNet needs (when the files are there) and start over.
// (pdo comes first: where it's a separate file, pdo_sqlite needs it loaded.)
$wanted = array('pdo', 'pdo_sqlite', 'sqlite3', 'gd', 'fileinfo', 'mbstring');
if (!extension_loaded('pdo_sqlite') && !getenv('NUTMEG_TRY_FLAGS')) {
  $ext_dir = dirname(PHP_BINARY).DIRECTORY_SEPARATOR.'ext';
  // No php.ini in use?  Then make sure the restarted PHP doesn't find one either.
  $flags = php_ini_loaded_file() === false ? array('-n') : array();
  array_push($flags, '-d', 'extension_dir='.$ext_dir);
  foreach ($wanted as $ext) {
    if (!extension_loaded($ext) &&
        (file_exists("$ext_dir/php_$ext.dll") || file_exists("$ext_dir/$ext.so"))) {
      array_push($flags, '-d', "extension=$ext");
    }
  }
  putenv('NUTMEG_TRY_FLAGS='.json_encode($flags));
  $args = array_merge(array(PHP_BINARY), $flags, array(__FILE__), array_slice($argv, 1));
  $p = proc_open($args, array(STDIN, STDOUT, STDERR), $pipes);
  exit($p ? proc_close($p) : 1);
}
if (!extension_loaded('pdo_sqlite')) {
  quit($windows
       ? "This PHP is missing its SQLite part. Download the PHP zip again from\n"
         ."windows.php.net (the \"VS17 x64 Non Thread Safe\" Zip) and unzip all of it."
       : "PHP's SQLite part isn't installed. On Linux Mint run:\n"
         ."  sudo apt install -y php-cli php-sqlite3 php-gd");
}
if (!extension_loaded('gd')) {
  say("(Note: PHP's image part (gd) isn't on, so racer and car photos won't work.)");
}

// ---- Practice folder ----
$home = getenv($windows ? 'USERPROFILE' : 'HOME');
$data = $home.DIRECTORY_SEPARATOR.'nutmeg-try';
if (in_array('--reset', $argv) && is_dir($data)) {
  $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($data, FilesystemIterator::SKIP_DOTS),
                                      RecursiveIteratorIterator::CHILD_FIRST);
  foreach ($it as $f) {
    $f->isDir() ? rmdir($f->getPathname()) : unlink($f->getPathname());
  }
  rmdir($data);
  say('Practice database removed.');
}
@mkdir("$data/config", 0777, true);
@mkdir("$data/data", 0777, true);

// DerbyNet's build normally makes this page header from a template (it isn't
// in git).  Without it, DerbyNet's own pages (setup, settings...) won't load.
$banner = "$here/website/inc/banner.inc";
if (!file_exists($banner)) {
  file_put_contents($banner, str_replace('@BRANCH@', 'nutmeg-derby',
                                         file_get_contents("$here/templates/banner.inc")));
}

// PHP's built-in server doesn't hand environment variables to DerbyNet, so a
// tiny router tells it where the practice config and database live.
file_put_contents("$data/router.php", <<<'EOF'
<?php
$base = __DIR__;
$_SERVER['DERBYNET_CONFIG_DIR'] = $base . DIRECTORY_SEPARATOR . 'config';
$_SERVER['DERBYNET_DATA_DIR'] = $base . DIRECTORY_SEPARATOR . 'data';
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (substr($path, -1) == '/') $path .= 'index.php';
$file = $_SERVER['DOCUMENT_ROOT'] . $path;
if (substr($path, -4) == '.php' && is_file($file)) {
  chdir(dirname($file));
  $_SERVER['SCRIPT_NAME'] = $path;
  $_SERVER['PHP_SELF'] = $path;
  require $file;
  return true;
}
return false;
EOF
);

// ---- Start the server ----
// Hand the server the same extension switches this PHP was started with.
$server_args = array_merge(array(PHP_BINARY),
                           json_decode(getenv('NUTMEG_TRY_FLAGS') ?: '[]', true));
array_push($server_args, '-S', "localhost:$port", '-t', "$here/website", "$data/router.php");
$log = "$data/server.log";
$server = proc_open($server_args, array(0 => array('pipe', 'r'),
                                        1 => array('file', $log, 'a'),
                                        2 => array('file', $log, 'a')), $pipes);
if (!$server) quit("Couldn't start the server.");

$up = false;
for ($i = 0; $i < 40 && !$up; ++$i) {
  usleep(250000);
  $st = proc_get_status($server);
  if (!$st['running']) {
    quit("Couldn't start the server. Is something else using port $port?\n"
         .@file_get_contents($log));
  }
  $up = @file_get_contents("$url/login.php") !== false;
}
if (!$up) quit("The server didn't answer. Details are in $log");

// ---- First run: make the practice database ----
$cookie = '';
function post($fields) {
  global $url, $cookie;
  $ctx = stream_context_create(array('http' => array(
    'method' => 'POST',
    'header' => "Content-Type: application/x-www-form-urlencoded\r\n"
                .($cookie ? "Cookie: $cookie\r\n" : ''),
    'content' => http_build_query($fields),
    'ignore_errors' => true)));
  $body = @file_get_contents("$url/action.php", false, $ctx);
  foreach ($http_response_header ?? array() as $h) {
    if (preg_match('/^Set-Cookie:\s*([^;]+)/i', $h, $m)) $cookie = $m[1];
  }
  $json = json_decode((string) $body, true);
  return @$json['outcome']['summary'] == 'success';
}
if (!file_exists("$data/config/config-database.inc")) {
  say('Setting up a practice database...');
  $ok = post(array('action' => 'setup.nodata',
                   'connection_string' => 'sqlite:'.$data.DIRECTORY_SEPARATOR.'data'
                                          .DIRECTORY_SEPARATOR.'practice.sqlite3',
                   'dbuser' => '', 'dbpass' => ''));
  $ok = $ok && post(array('action' => 'role.login', 'name' => 'RaceCoordinator',
                          'password' => 'doyourbest'));
  $ok = $ok && post(array('action' => 'database.execute', 'script' => 'schema'));
  if (!$ok) {
    @unlink("$data/config/config-database.inc");
    proc_terminate($server);
    quit("Setting up the practice database didn't work. Details are in $log");
  }
}

say('');
say("NutmegDerby is running:  $url/nutmeg.php");
say('Log in as RaceCoordinator, password: doyourbest');
say('Close this window (or press Ctrl+C) to stop it.');
if ($windows) {
  pclose(popen("start \"\" \"$url/nutmeg.php\"", 'r'));
} else if (PHP_OS_FAMILY == 'Darwin') {
  exec('open '.escapeshellarg("$url/nutmeg.php"));
} else {
  exec('xdg-open '.escapeshellarg("$url/nutmeg.php").' >/dev/null 2>&1 &');
}
exit(proc_close($server));
