<script setup lang="ts">
	import { computed, reactive, ref } from "vue";
	import type { ReviewTarget, VideoReviewDecision, VideoReviewDetail } from "api/Video/VideoReviewDto";
	import { reviewReasonLabel } from "utils/video-review";

	interface DecisionDraft {
		result?: "approve" | "reject";
		codes: string[];
		detail: string;
	}

	const props = defineProps<{ detail: VideoReviewDetail; disabled?: boolean; busy?: boolean }>();
	const emit = defineEmits<{ submit: [decisions: VideoReviewDecision[]] }>();
	const draft = reactive<Partial<Record<ReviewTarget, DecisionDraft>>>({});
	const wholeReject = ref(false);
	const recordParts = ref(false);
	const canRejectWhole = computed(() => props.detail.video.reviewStatus === "pending");
	const reasonOptions = computed(() => props.detail.reasonTemplates.map(template => ({ label: reviewReasonLabel(template), value: template.code })));
	const targets = computed<{ target: ReviewTarget; label: string }[]>(() => {
		const { video, targets } = props.detail;
		const titleOf = (id: string) => {
			const index = video.videoPart.findIndex(part => part.partId === id);
			if (index < 0) return id;
			return `P${index + 1} ${video.videoPart[index].videoPartTitle || ""}`.trim();
		};
		return [
			...targets.metadata ? [{ target: "metadata" as const, label: "元数据修订" }] : [],
			...targets.targetPartIds.map(id => ({ target: `part:${id}` as const, label: titleOf(id) })),
			...targets.partSourceIds.map(id => ({ target: `partSource:${id}` as const, label: `${titleOf(id)} · 换源修订` })),
			...(targets.partTitleIds ?? []).map(id => ({ target: `partTitle:${id}` as const, label: `${titleOf(id)} · 标题修订` })),
		];
	});
	const rows = computed(() => {
		const list = wholeReject.value
			? [{ target: "video" as const, label: "整稿打回理由" }, ...recordParts.value ? targets.value : []]
			: targets.value;
		return list.map(({ target, label }) => {
			const value = draft[target] ?? { codes: [], detail: "" };
			const defaultResult = wholeReject.value && target !== "video" ? "approve" : undefined;
			const result = value.result ?? defaultResult;
			return { target, label, value: { ...value, result } };
		});
	});
	const valid = computed(() => rows.value.length > 0 && rows.value.every(({ value }) =>
		!!value.result && (value.result === "approve" || !!value.codes.length || !!value.detail.trim())));
	const hasRejection = computed(() => rows.value.some(row => row.value.result === "reject"));

	function change(target: ReviewTarget, patch: Partial<DecisionDraft>) {
		draft[target] = { codes: [], detail: "", ...draft[target], ...patch };
	}

	function changeWholeReject(value: boolean) {
		wholeReject.value = value;
		if (value) change("video", { result: "reject" });
	}

	function approveAll() {
		wholeReject.value = false;
		for (const { target } of targets.value) change(target, { result: "approve" });
	}

	function submit() {
		if (!valid.value || props.disabled || props.busy) return;
		const decisions: VideoReviewDecision[] = [];
		for (const { target, value } of rows.value) {
			if (value.result === "approve") decisions.push({ target, result: "approve" });
			if (value.result === "reject")
				decisions.push({ target, result: "reject", reasonCodes: value.codes, reasonDetail: value.detail.trim() || undefined });
		}
		emit("submit", decisions);
	}
</script>

<template>
	<NCard title="审核决策" size="small">
		<template #header-extra>
			<NButton v-if="targets.length" text type="primary" :disabled="disabled || busy" @click="approveAll">全部通过</NButton>
		</template>
		<form class="space-y-4" @submit.prevent="submit">
			<div v-if="canRejectWhole" class="flex flex-col items-start gap-2">
				<NCheckbox :checked="wholeReject" :disabled="disabled || busy" @update:checked="changeWholeReject">整稿打回</NCheckbox>
				<NCheckbox v-if="wholeReject && targets.length" v-model:checked="recordParts" :disabled="disabled || busy">
					同时记录具体分 P 的打回理由
				</NCheckbox>
			</div>
			<NSpace v-for="row in rows" :key="row.target" vertical :wrapItem="false">
				<NFlex justify="space-between" align="center">
					<strong>{{ row.label }}</strong>
					<NRadioGroup v-if="row.target !== 'video'" :value="row.value.result" :disabled="disabled || busy" @update:value="result => change(row.target, { result: result === 'approve' ? 'approve' : 'reject' })">
						<NRadioButton value="approve">{{ wholeReject ? '保留待审' : '通过' }}</NRadioButton>
						<NRadioButton value="reject">打回</NRadioButton>
					</NRadioGroup>
				</NFlex>
				<template v-if="row.value.result === 'reject'">
					<NSelect
						v-if="reasonOptions.length"
						:value="row.value.codes"
						:options="row.value.codes.length < 10 ? reasonOptions : reasonOptions.map(option => ({ ...option, disabled: !row.value.codes.includes(option.value) }))"
						:disabled="disabled || busy"
						:aria-label="`${row.label}理由`"
						placeholder="选择理由"
						multiple
						@update:value="codes => change(row.target, { codes })"
					/>
					<NInput
						:value="row.value.detail"
						:disabled="disabled || busy"
						:aria-label="`${row.label}补充说明`"
						placeholder="补充说明（未选理由时必填）"
						type="textarea"
						:maxlength="2000"
						@update:value="detail => change(row.target, { detail })"
					/>
				</template>
			</NSpace>
			<NAlert v-if="canRejectWhole && hasRejection && !wholeReject" type="warning">新稿有任一分 P 打回时，整稿不会发布。通过的分 P 结论会保留在本次审核记录中。</NAlert>
			<NButton type="primary" attrType="submit" :loading="busy" :disabled="disabled || !valid">提交决策</NButton>
		</form>
	</NCard>
</template>
