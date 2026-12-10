<script setup lang="ts">
	import type { VideoReviewVideo } from "api/Video/VideoReviewDto";
	import { videoReviewStatusLabels } from "utils/video-review";

	defineProps<{ video: VideoReviewVideo }>();
</script>

<template>
	<NSpace size="small" :wrapItem="false" class="min-w-28">
		<NTag size="small" :type="video.reviewStatus === 'approved' ? 'success' : video.reviewStatus === 'rejected' ? 'error' : 'warning'">{{ videoReviewStatusLabels[video.reviewStatus] }}</NTag>
		<NTag v-if="video.isLocked" size="small" type="error">已锁定</NTag>
		<NTag v-if="video.isHighlighted" size="small" type="info">已高亮</NTag>
		<NTag v-if="video.assetState === 'waiting'" size="small" type="warning">等待转码</NTag>
		<NTag v-if="video.assetState === 'failed'" size="small" type="error">转码失败</NTag>
		<NTag v-if="video.pendingPartCount" size="small" type="warning">{{ video.pendingPartCount }} P 待审</NTag>
		<NTag v-if="video.rejectedPartCount" size="small" type="error">{{ video.rejectedPartCount }} P 打回</NTag>
		<NTag v-if="video.hasPendingRevision" size="small" type="warning">修订待审</NTag>
		<NTag v-if="video.hasRejectedRevision" size="small" type="error">修订打回</NTag>
	</NSpace>
</template>
