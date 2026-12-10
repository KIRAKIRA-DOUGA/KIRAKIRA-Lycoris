<script setup lang="ts">
	import { computed, onMounted, reactive, ref, shallowRef } from "vue";
	import { listReviewVideos, getVideoReviewDetail, reviewErrorMessage } from "api/Video/VideoReviewController";
	import type { VideoReviewDetail, VideoReviewListFilter, VideoReviewVideo } from "api/Video/VideoReviewDto";
	import { formatReviewDate, reviewRoute } from "utils/video-review";
	import { getPageCountByDataCount } from "utils/pagination";
	import VideoReviewStatus from "components/VideoReviewStatus.vue";
	import VideoReviewActions from "components/VideoReviewActions.vue";

	const filter = reactive({ kvid: null as number | null, uploaderId: null as number | null, keyword: "", status: null as string | null, videoCategory: "" });
	const statuses = [
		{ label: "待审核", value: "pending" },
		{ label: "已通过", value: "approved" },
		{ label: "已打回", value: "rejected" },
		{ label: "已锁定", value: "locked" },
		{ label: "已高亮", value: "highlighted" },
		{ label: "等待转码", value: "waiting" },
		{ label: "转码失败", value: "failed" },
		{ label: "修订待审", value: "revision_pending" },
	];
	const filters = shallowRef<VideoReviewListFilter>({ page: 1, pageSize: 20 });
	const rows = shallowRef<VideoReviewVideo[]>([]);
	const total = ref(0);
	const pageCount = computed(() => getPageCountByDataCount(total.value, filters.value.pageSize));
	const loading = ref(false);
	const error = ref("");
	const actionDetail = shallowRef<VideoReviewDetail>();
	const actionOpen = ref(false);
	const actionLoading = ref(false);
	const actionError = ref("");
	let sequence = 0;
	let actionSequence = 0;

	async function loadPage(page: number, pageSize = filters.value.pageSize) {
		const request = ++sequence;
		filters.value = { ...filters.value, page, pageSize };
		loading.value = true;
		error.value = "";
		try {
			const result = await listReviewVideos(filters.value);
			if (request !== sequence) return;
			rows.value = result.videos;
			total.value = result.total;
			if (page > pageCount.value) await loadPage(pageCount.value);
		} catch (cause) {
			if (request === sequence) error.value = reviewErrorMessage(cause);
		} finally {
			if (request === sequence) loading.value = false;
		}
	}

	function search() {
		const { kvid, uploaderId, keyword, status, videoCategory } = filter;
		filters.value = {
			page: 1,
			pageSize: filters.value.pageSize,
			kvid: kvid ?? undefined,
			uploaderId: uploaderId ?? undefined,
			keyword: keyword.trim() || undefined,
			status: status ?? undefined,
			videoCategory: videoCategory.trim() || undefined,
		};
		void loadPage(1);
	}

	async function loadActions(videoId: number) {
		const request = ++actionSequence;
		actionDetail.value = undefined;
		actionOpen.value = true;
		actionError.value = "";
		actionLoading.value = true;
		try {
			const detail = await getVideoReviewDetail(videoId);
			if (request !== actionSequence) return;
			actionDetail.value = detail;
		} catch (cause) {
			if (request === actionSequence) actionError.value = reviewErrorMessage(cause);
		} finally {
			if (request === actionSequence) actionLoading.value = false;
		}
	}

	function changed() {
		actionOpen.value = false;
		void loadPage(filters.value.page);
	}

	function invalidateActions(text: string) {
		actionDetail.value = undefined;
		actionError.value = text;
		void loadPage(filters.value.page);
	}

	onMounted(() => void loadPage(1));
</script>

<template>
	<div class="container max-sm:px-5">
		<PageHeading>视频管理</PageHeading>
		<form class="mb-5 grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-[repeat(5,minmax(0,1fr))_auto]" @submit.prevent="search">
			<NInputNumber v-model:value="filter.kvid" aria-label="KVID" placeholder="KVID" :min="1" :precision="0" :showButton="false" clearable />
			<NInputNumber v-model:value="filter.uploaderId" aria-label="UP 主 UID" placeholder="UP 主 UID" :min="1" :precision="0" :showButton="false" clearable />
			<NInput v-model:value="filter.keyword" aria-label="标题" placeholder="标题关键词" clearable />
			<NSelect v-model:value="filter.status" aria-label="状态" placeholder="稿件状态" :options="statuses" clearable />
			<NInput v-model:value="filter.videoCategory" aria-label="分区" placeholder="分区" clearable />
			<NButton type="primary" attrType="submit" :loading="loading">查询</NButton>
		</form>
		<NAlert v-if="error" type="error" class="mb-4">{{ error }}</NAlert>
		<NSpin :show="loading">
			<div class="overflow-x-auto">
				<NTable :bordered="false" :singleLine="false">
					<thead>
						<tr>
							<th scope="col">稿件</th>
							<th scope="col">UP 主</th>
							<th scope="col">分区</th>
							<th scope="col">审核状态</th>
							<th scope="col">发布时间 / 最近编辑</th>
							<th scope="col">操作</th>
						</tr>
					</thead>
					<tbody>
						<tr v-for="row in rows" :key="row.videoId">
							<td>
								<RouterLink :to="reviewRoute(row.videoId, 'manage')" class="flex min-w-48 items-center gap-3">
									<img v-if="row.image" :src="row.image" alt="" class="aspect-video w-20 shrink-0 rounded object-cover" loading="lazy" />
									<span class="min-w-0">
										<strong class="block">{{ row.title || '未命名稿件' }}</strong>
										<NText depth="3">KVID {{ row.videoId }}</NText>
									</span>
								</RouterLink>
							</td>
							<td>{{ row.uploader?.userNickname || row.uploader?.username || '—' }}<br v-if="row.uploader" />UID {{ row.uploaderId ?? row.uploader?.uid ?? '—' }}</td>
							<td>{{ row.videoCategory || '—' }}</td>
							<td><VideoReviewStatus :video="row" /></td>
							<td class="whitespace-nowrap">{{ formatReviewDate(row.publishedAt ?? (row.reviewStatus === 'approved' ? row.uploadDate : undefined)) }}<br />{{ formatReviewDate(row.editDateTime) }}</td>
							<td>
								<NSpace :wrapItem="false">
									<RouterLink :to="reviewRoute(row.videoId, 'manage')"><NButton text type="primary">详情</NButton></RouterLink>
									<NButton v-if="!row.permissions || row.permissions.lock || row.permissions.unlock || row.permissions.highlight || row.permissions.unhighlight || row.permissions.delete" size="small" @click="loadActions(row.videoId)">管理</NButton>
								</NSpace>
							</td>
						</tr>
					</tbody>
				</NTable>
			</div>
			<NEmpty v-if="!rows.length && !loading && !error" description="没有符合条件的稿件" class="my-10" />
		</NSpin>
		<NPagination
			v-if="total"
			class="mt-5 justify-end"
			:page="filters.page"
			:pageCount
			:pageSize="filters.pageSize"
			:pageSizes="[10, 20, 50]"
			showSizePicker
			@update:page="page => loadPage(page)"
			@update:pageSize="size => loadPage(1, size)"
		/>
		<NModal v-model:show="actionOpen" preset="card" title="稿件管理操作" class="max-w-sm">
			<NSpin :show="actionLoading">
				<NAlert v-if="actionError" type="error">{{ actionError }}</NAlert>
				<template v-if="actionDetail">
					<div class="mb-4">{{ actionDetail.video.title || '未命名稿件' }} · KVID {{ actionDetail.video.videoId }}</div>
					<VideoReviewActions
						:detail="actionDetail"
						@changed="changed"
						@invalidated="invalidateActions"
					/>
				</template>
			</NSpin>
		</NModal>
	</div>
</template>
