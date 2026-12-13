-- UGC ระดับ B: media asset + post fields + report
-- ใช้เมื่อ DB ถูกสร้างด้วยสคริปต์ SQL เดิม (ไม่มี Prisma migrations)
-- รันด้วย: npx prisma db execute --file prisma/ugc_migration.sql

ALTER TABLE `media`
  ADD COLUMN `bytes` INTEGER NULL,
  ADD COLUMN `duration` INTEGER NULL,
  ADD COLUMN `height` INTEGER NULL,
  ADD COLUMN `publicId` VARCHAR(255) NULL,
  ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN `width` INTEGER NULL,
  MODIFY `url` VARCHAR(1024) NOT NULL,
  MODIFY `caption` TEXT NULL;

ALTER TABLE `mediacomment`
  ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'PUBLISHED',
  MODIFY `text` TEXT NOT NULL;

ALTER TABLE `userpost`
  ADD COLUMN `commentCount` INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN `mediaId` VARCHAR(191) NULL,
  ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'PUBLISHED',
  ADD COLUMN `stayId` VARCHAR(191) NULL,
  ADD COLUMN `type` VARCHAR(191) NOT NULL DEFAULT 'image',
  MODIFY `caption` TEXT NULL;

CREATE TABLE `Report` (
  `id` VARCHAR(191) NOT NULL,
  `targetType` VARCHAR(191) NOT NULL,
  `targetId` VARCHAR(191) NOT NULL,
  `reporterId` VARCHAR(191) NOT NULL,
  `reason` VARCHAR(191) NOT NULL,
  `detail` TEXT NULL,
  `status` VARCHAR(191) NOT NULL DEFAULT 'OPEN',
  `handledBy` VARCHAR(191) NULL,
  `handledAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `Report_status_createdAt_idx`(`status`, `createdAt`),
  INDEX `Report_targetType_targetId_idx`(`targetType`, `targetId`),
  UNIQUE INDEX `Report_reporterId_targetType_targetId_key`(`reporterId`, `targetType`, `targetId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE INDEX `Media_userId_createdAt_idx` ON `media`(`userId`, `createdAt`);
CREATE INDEX `MediaComment_postId_createdAt_idx` ON `mediacomment`(`postId`, `createdAt`);
CREATE UNIQUE INDEX `UserPost_mediaId_key` ON `userpost`(`mediaId`);
CREATE INDEX `UserPost_status_createdAt_idx` ON `userpost`(`status`, `createdAt`);
CREATE INDEX `UserPost_userId_createdAt_idx` ON `userpost`(`userId`, `createdAt`);
CREATE INDEX `UserPost_stayId_idx` ON `userpost`(`stayId`);

ALTER TABLE `userpost`
  ADD CONSTRAINT `UserPost_stayId_fkey` FOREIGN KEY (`stayId`) REFERENCES `stay`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `UserPost_mediaId_fkey` FOREIGN KEY (`mediaId`) REFERENCES `media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `Report`
  ADD CONSTRAINT `Report_reporterId_fkey` FOREIGN KEY (`reporterId`) REFERENCES `user`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
