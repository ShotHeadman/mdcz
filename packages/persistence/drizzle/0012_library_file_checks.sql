CREATE TABLE `library_file_checks` (
  `library_id` text PRIMARY KEY NOT NULL REFERENCES `media_libraries`(`id`) ON DELETE CASCADE,
  `report_json` text NOT NULL
) STRICT;
