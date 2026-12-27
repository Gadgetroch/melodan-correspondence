<?php
/** Reads and rewrites a data file without ever seeing half of it; shared by async.php and friends.php. Called alone, it answers nothing. */

/** Waits for a write in progress to end; null if the file does not exist. */
function readShared(string $path): ?string {
    $handle = @fopen($path, 'r');
    if (!$handle) return null;
    flock($handle, LOCK_SH);
    $text = stream_get_contents($handle);
    fclose($handle);
    return $text === false ? null : $text;
}

/** The file is already locked; false if the disk did not take everything. */
function overwrite($handle, string $text): bool {
    rewind($handle);
    return fwrite($handle, $text) === strlen($text) && ftruncate($handle, strlen($text)) && fflush($handle);
}
