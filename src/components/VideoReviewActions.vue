<script setup lang="ts">
	import { computed, ref } from "vue";
	import { useMessage } from "naive-ui";
	import { createVideoReviewWriter, reviewContextChanged, reviewErrorMessage } from "api/Video/VideoReviewController";
	import type { VideoReviewContext, VideoReviewDetail } from "api/Video/VideoReviewDto";

	type Action = "lock" | "unlock" | "delete" | "highlight" | "unhighlight";
	const props = defineProps<{ detail: VideoReviewDetail; disabled?: boolean }>();
	const emit = defineEmits<{ changed: [action: Action]; invalidated: [message: string] }>();
	const messages = useMessage();
	const write = createVideoReviewWriter();
	const active = ref<Action>();
	const text = ref("");
	const busy = ref(false);
	const error = ref("");
	const show = computed({ get: () => !!active.value, set: value => { if (!value && !busy.value) active.value = undefined; } });
	const actions: { key: Action; label: string; note?: string; description: string; danger?: boolean }[] = [
		{ key: "lock", label: "锁定", note: "锁定理由", description: "锁定后稿件会立即下架，并结束当前租约或讨论轮次。", danger: true },
		{ key: "unlock", label: "解锁", description: "解锁后，稿件按现有审核状态恢复公开或待审。" },
		{ key: "highlight", label: "发起高亮", note: "讨论说明", description: "稿件会退出随机池，当前租约也会结束。" },
		{ key: "unhighlight", label: "取消高亮", description: "结束当前讨论轮次。稿件仍待审时会按领取条件返回随机池。" },
		{ key: "delete", label: "管理删除", description: "确认管理删除此稿件？公开页面和现有审核任务会立即移除。", danger: true },
	];
	const current = computed(() => actions.find(action => action.key === active.value));
	const available = computed(() => actions.filter(action => props.detail.permissions[action.key]));
	const label = computed(() => current.value?.label ?? "");

	function open(action: Action) {
		active.value = action;
		text.value = "";
		error.value = "";
	}

	async function submit() {
		const action = active.value;
		if (!action || busy.value || props.disabled) return;
		const value = text.value.trim();
		if (current.value?.note && !value) return;
		const { video, claim } = props.detail;
		const context: VideoReviewContext = {
			videoId: video.videoId,
			reviewVersion: video.reviewVersion,
			claimId: claim?.claimId,
			highlightSessionId: video.highlightSessionId,
		};
		busy.value = true;
		error.value = "";
		try {
			switch (action) {
				case "lock": await write("admin/lock", { ...context, reason: value }); break;
				case "unlock": await write("admin/unlock", context); break;
				case "delete": await write("admin/delete", context); break;
				case "highlight": await write("review/highlight", { ...context, note: value }); break;
				case "unhighlight": await write("review/unhighlight", context); break;
				default: return;
			}
			messages.success(`${label.value}成功`);
			active.value = undefined;
			emit("changed", action);
		} catch (cause) {
			error.value = reviewErrorMessage(cause);
			if (reviewContextChanged(cause)) {
				active.value = undefined;
				emit("invalidated", error.value);
			}
		} finally {
			busy.value = false;
		}
	}
</script>

<template>
	<NSpace v-if="available.length" :wrapItem="false">
		<NButton
			v-for="action in available"
			:key="action.key"
			:type="action.danger ? 'error' : 'default'"
			secondary
			:disabled="disabled || busy"
			@click="open(action.key)"
		>{{ action.label }}</NButton>
	</NSpace>
	<NText v-else depth="3">当前稿件无可执行的管理操作。</NText>
	<NModal v-model:show="show" preset="card" :title="label" :maskClosable="false" class="max-w-md">
		<form @submit.prevent="submit">
			<NP>{{ current?.description }}</NP>
			<NFormItem v-if="current?.note" :label="current.note">
				<NInput v-model:value="text" type="textarea" :maxlength="2000" showCount :disabled="busy" />
			</NFormItem>
			<NAlert v-if="error" type="error" class="my-3">{{ error }}</NAlert>
			<NSpace justify="end">
				<NButton :disabled="busy" @click="show = false">取消</NButton>
				<NButton :type="current?.danger ? 'error' : 'primary'" attrType="submit" :loading="busy" :disabled="disabled || !!current?.note && !text.trim()">确认{{ label }}</NButton>
			</NSpace>
		</form>
	</NModal>
</template>
