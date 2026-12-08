<script setup lang="ts">
	import { computed, onMounted, ref, shallowRef } from "vue";
	import { listHighlightedVideos, reviewErrorMessage } from "api/Video/VideoReviewController";
	import type { VideoReviewVideo } from "api/Video/VideoReviewDto";
	import { formatReviewDate, reviewRoute, videoReviewStanceLabels } from "utils/video-review";
	import { getPageCountByDataCount } from "utils/pagination";

	const rows = shallowRef<VideoReviewVideo[]>([]);
	const page = ref(1);
	const total = ref(0);
	const pageSize = 20;
	const loading = ref(false);
	const error = ref("");
	const pageCount = computed(() => getPageCountByDataCount(total.value, pageSize));
	let sequence = 0;

	async function load(requestedPage = page.value) {
		const request = ++sequence;
		loading.value = true;
		error.value = "";
		try {
			const result = await listHighlightedVideos(requestedPage, pageSize);
			if (request !== sequence) return;
			page.value = result.page;
			rows.value = result.videos;
			total.value = result.total;
		} catch (cause) {
			if (request === sequence) error.value = reviewErrorMessage(cause);
		} finally {
			if (request === sequence) loading.value = false;
		}
	}

	onMounted(() => void load());
</script>

<template>
	<div class="container max-sm:px-5">
		<NSpace align="center" justify="space-between" :wrapItem="false">
			<PageHeading>高亮讨论池</PageHeading>
			<NButton :loading="loading" @click="load()">刷新</NButton>
		</NSpace>
		<NAlert v-if="error" type="error" class="mb-4">{{ error }}</NAlert>
		<NSpin :show="loading">
			<NSpace vertical size="large" :wrapItem="false">
				<NCard v-for="row in rows" :key="row.videoId" :title="row.title || '未命名稿件'" size="small">
					<template #header-extra>
						<RouterLink :to="reviewRoute(row.videoId, 'highlight')"><NButton text type="primary">进入讨论</NButton></RouterLink>
					</template>
					<NText depth="3">KVID {{ row.videoId }} · 发起人 UID {{ row.highlightedByUid ?? '—' }} · {{ formatReviewDate(row.highlightedAt) }}</NText>
					<NP class="whitespace-pre-wrap">{{ row.highlightNote }}</NP>
					<NSpace size="small" :wrapItem="false">
						<NTag size="small">{{ row.highlightCommentCount ?? 0 }} 条意见</NTag>
						<NTag v-for="(label, stance) in videoReviewStanceLabels" :key="stance" size="small">{{ label }} {{ row.stanceCounts?.[stance] ?? 0 }}</NTag>
					</NSpace>
				</NCard>
			</NSpace>
			<NEmpty v-if="!rows.length && !loading && !error" class="mt-10" description="当前没有高亮讨论" />
		</NSpin>
		<NPagination v-if="total" class="mt-5 justify-end" :page :pageCount @update:page="load" />
	</div>
</template>
