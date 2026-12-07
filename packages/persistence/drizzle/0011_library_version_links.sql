CREATE TABLE `library_item_assets_new` (
  `id` text PRIMARY KEY NOT NULL,
  `item_id` text NOT NULL REFERENCES `library_items`(`id`) ON DELETE CASCADE,
  `file_id` text,
  `kind` text NOT NULL,
  `uri` text NOT NULL,
  `root_id` text REFERENCES `media_roots`(`id`) ON DELETE RESTRICT,
  `relative_path` text,
  `published` integer NOT NULL DEFAULT 0 CHECK (`published` IN (0, 1)),
  `created_at` integer NOT NULL,
  CHECK ((`root_id` IS NULL) = (`relative_path` IS NULL)),
  CHECK ((`kind` IN ('subtitle', 'link')) = (`file_id` IS NOT NULL)),
  FOREIGN KEY (`item_id`, `file_id`) REFERENCES `library_item_files` (`item_id`, `id`) ON DELETE CASCADE
) STRICT;
--> statement-breakpoint
INSERT INTO `library_item_assets_new` (
  `id`, `item_id`, `file_id`, `kind`, `uri`, `root_id`, `relative_path`, `published`, `created_at`
)
SELECT
  asset.`id`,
  asset.`item_id`,
  CASE
    WHEN asset.`kind` = 'link' AND asset.`file_id` IS NULL
      THEN (SELECT file.`id` FROM `library_item_files` AS file WHERE file.`item_id` = asset.`item_id`)
    ELSE asset.`file_id`
  END,
  asset.`kind`,
  asset.`uri`,
  asset.`root_id`,
  asset.`relative_path`,
  asset.`published`,
  asset.`created_at`
FROM `library_item_assets` AS asset
WHERE asset.`kind` <> 'link'
  OR asset.`file_id` IS NOT NULL
  OR (SELECT count(*) FROM `library_item_files` AS file WHERE file.`item_id` = asset.`item_id`) = 1;
--> statement-breakpoint
DROP TABLE `library_item_assets`;
--> statement-breakpoint
ALTER TABLE `library_item_assets_new` RENAME TO `library_item_assets`;
--> statement-breakpoint
CREATE INDEX `library_item_assets_item_idx` ON `library_item_assets` (`item_id`);
--> statement-breakpoint
CREATE INDEX `library_item_assets_file_idx` ON `library_item_assets` (`file_id`);
--> statement-breakpoint
CREATE INDEX `library_item_assets_output_idx` ON `library_item_assets` (`root_id`, `relative_path`);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_item_assets_public_scope_idx`
ON `library_item_assets` (`item_id`, `kind`, ifnull(`root_id`, ''), ifnull(`relative_path`, `uri`))
WHERE `file_id` IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `library_item_assets_file_scope_idx`
ON `library_item_assets` (`item_id`, `file_id`, `kind`, ifnull(`root_id`, ''), ifnull(`relative_path`, `uri`))
WHERE `file_id` IS NOT NULL;
