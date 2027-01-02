<script setup lang="tsx">
	type UserList = AdminGetUserInfoResponseDto["result"];
	type UserRow = NonNullable<UserList>[number];
	const message = useMessage();

	const isShowClearUserInfoModal = ref(false);
	const isShowEditUserInfoModal = ref(false);
	const isShowBanUserModal = ref(false);

	const isClearingUserInfo = ref(false);
	const isEditingUserInfo = ref(false);
	const isBanUser = ref(false);

	const clearTarget = ref<AdminClearUserInfoRequestDto | null>(null);
	const enteredClearUid = ref("");
	const isClearUidConfirmed = computed(() => clearTarget.value !== null && enteredClearUid.value === String(clearTarget.value.uid));
	const avatarTarget = shallowRef<Pick<UserRow, "uid" | "UUID" | "avatar" | "userNickname"> | null>(null);
	const avatarPreview = computed(() => {
		const avatar = avatarTarget.value?.avatar;
		// Rosales 保存图片文件名，旧版文件名还包含公开 UID。仅从相应环境的图片服务加载预览。
		if (!avatar || !/^avatar-(?:\d+-)?[a-zA-Z0-9]+-\d+$/.test(avatar)) return;
		const delivery = backendUri.startsWith("https://rosales.kirakira.moe/")
			? "https://kirafile.com/cdn-cgi/imagedelivery/Gyz90amG54C4b_dtJiRpYg"
			: "https://kirakira-image.starcitizen.rip/cdn-cgi/imagedelivery/nLUFLrrgVwzQdEx8eL5BaA";
		return `${delivery}/${avatar}/w=112,h=112,fit=cover`;
	});
	const enteredAvatarUid = ref("");
	const isAvatarUidConfirmed = computed(() => avatarTarget.value !== null && enteredAvatarUid.value === String(avatarTarget.value.uid));
	const isRemovingAvatar = ref(false);
	const banUid = ref<number | null>(null);
	const enteredBanUid = ref("");
	const confirmedBanUid = computed(() => enteredBanUid.value === String(banUid.value) ? banUid.value : null);
	const searchUserUid = ref<number | null>(null);
	const currentSortKey = ref<string | null>("uid");
	const currentSortOrder = ref<"ascend" | "descend" | false>("ascend");
	const defaultEditUserInfoData = {
		uid: -1,
		uuid: "",
		email: "",
		userNickname: "",
		username: "",
		signature: "",
		gender: "",
		userBirthday: "",
		userCreateDateTime: -1,
		isUpdatedAfterReview: false,
	};
	const editUserInfoData = reactive({ ...defaultEditUserInfoData });

	const getOptions = (row: UserRow) => [
		{
			label: "编辑",
			key: "editProfile",
			icon: () => <Icon name="edit" />,
		},
		{
			label: "移除头像",
			key: "removeAvatar",
			icon: () => <Icon name="hideImage" />,
			disabled: !row.avatar?.trim() || isRemovingAvatar.value,
		},
		{
			label: () => <span class="text-red-500">封禁</span>,
			key: "ban",
			icon: () => <Icon name="block" />,
		}];

	const handleSelect = (key: string, row: UserRow) => {
		switch (key) {
			case "editProfile":
				refreshEditUserInfo(row);
				break;
			case "removeAvatar":
				openRemoveAvatarModal(row);
				break;
			case "ban":
				openBanUserModal(row.uid);
				break;

			default:
				break;
		}
	};

	const userList = ref<UserList>([]);
	// Vue 的开发警告会打印表格行。只将展示字段传入表格，操作通过闭包绑定原记录。
	const tableRows = computed(() => (userList.value ?? []).map(row => ({
		uid: row.uid,
		userNickname: row.userNickname,
		username: row.username,
		email: row.email,
		roles: row.roles,
		userCreateDateTime: row.userCreateDateTime,
		renderActions: () => (
			<NSpace>
				{() => [
					<NDropdown options={getOptions(row)} trigger="click" placement="bottom-end" onSelect={(key: string) => handleSelect(key, row)}>
						{() => <NButton strong secondary size="small" class="mie-2">{{ icon: () => <Icon name="moreHoriz" /> }}</NButton>}
					</NDropdown>,
					<NButton type="error" strong secondary size="small" class="mie-2" onClick={() => openClearUserInfoModal(row)}>{{ icon: () => <Icon name="delete" /> }}</NButton>,
				]}
			</NSpace>
		),
	})));

	const columns = computed<DataTableColumns<typeof tableRows.value[number]>>(() => [
		{
			title: "UID",
			key: "uid",
			sorter: "default",
			sortOrder: currentSortKey.value === "uid" ? currentSortOrder.value : false,
		},
		{
			title: "昵称",
			key: "userNickname",
			sorter: "default",
			sortOrder: currentSortKey.value === "userNickname" ? currentSortOrder.value : false,
		},
		{
			title: "用户名",
			key: "username",
		},
		{
			title: "邮箱",
			key: "email",
		},
		{
			title: "角色",
			key: "roles",
			render(row) {
				if (!row.roles?.length) return h(NTag, { style: { marginRight: "6px" }, type: "info", bordered: false }, { default: () => "user" });
				const roles = row.roles.map(roleKey => {
					return h(NTag, { style: { marginRight: "6px" }, type: "info", bordered: false }, { default: () => roleKey });
				});
				return roles;
			},
		},
		{
			title: "注册时间",
			key: "userCreateDateTime",
			sorter: "default",
			sortOrder: currentSortKey.value === "userCreateDateTime" ? currentSortOrder.value : false,
			render(row) {
				if (row.userCreateDateTime === undefined) return h(NText, { depth: 3 }, () => "未记录");
				const result = formatDateTime(row.userCreateDateTime);
				if (!result) return h(NText, { depth: 3 }, () => "未记录");
				return h("div", { class: "time-wrapper" }, [h("div", result.formatted),
				]);
			} },
		{
			title: "操作",
			key: "actions",
			render: row => row.renderActions(),
		},
	]);

	const userListCount = ref(0);
	const pagination = reactive({
		page: 1,
		pageSize: 50,
		showSizePicker: true,
		pageSizes: [5, 10, 20, 50, 100, 200],
		onChange: async (page: number) => {
			pagination.page = page;
			await getUserInfo();
		},
		onUpdatePageSize: async (pageSize: number) => {
			pagination.pageSize = pageSize;
			pagination.page = 1;
			await getUserInfo();
		},
	});
	const userListPageCount = computed(() => getPageCountByDataCount(userListCount.value, pagination.pageSize));

	/**
	 * 获取用户列表
	 */
	async function getUserInfo() {
		let apiSortBy: string | undefined = undefined;
		let apiSortOrder: "ascend" | "descend" | undefined = undefined;
		if (currentSortKey.value && currentSortOrder.value) {
			switch (currentSortKey.value) {
				case "uid":
					apiSortBy = "uid";
					break;
				case "userNickname":
					apiSortBy = "userNickname";
					break;
				case "userCreateDateTime":
					apiSortBy = "createDateTime";
					break;
				default:
					apiSortBy = "uid";
					break;
			}
			apiSortOrder = currentSortOrder.value;
		} else {
			apiSortBy = undefined;
			apiSortOrder = undefined;
		}

		const getUserListRequest: AdminGetUserInfoRequestDto = {
			isOnlyShowUserInfoUpdatedAfterReview: false,
			uid: searchUserUid.value ?? -1,
			sortBy: apiSortBy ?? "uid",
			sortOrder: apiSortOrder ?? "ascend",
			pagination: {
				page: pagination.page,
				pageSize: pagination.pageSize,
			},
		};

		try {
			const getUserInfoResult = await adminGetUserInfo(getUserListRequest);
			if (getUserInfoResult.success) {
				userList.value = getUserInfoResult.result;
				userListCount.value = getUserInfoResult.totalCount ?? 0;
			} else
				console.error("ERROR", "获取用户列表失败。");
		} catch (error) {
			console.error("ERROR", "请求用户列表时出错:", error);
		}
	}

	/**
	 * 处理排序变化
	 * @param options 排序选项
	 */
	async function handleSorterChange(options: { columnKey: string | number | null; sorter: string; order: "ascend" | "descend" | false }) {
		currentSortKey.value = options.columnKey as string | null;
		currentSortOrder.value = options.order;
		pagination.page = 1;
		await getUserInfo();
	}

	/**
	 * 封禁用户
	 */
	async function banUser() {
		const uid = confirmedBanUid.value;
		if (uid === null || !isShowBanUserModal.value || isBanUser.value) return;
		isBanUser.value = true;
		try {
			const { success, result } = await adminGetUserRolesController({ uid });
			if (!isShowBanUserModal.value || confirmedBanUid.value !== uid) return;
			if (!success || result?.uid !== uid || typeof result.uuid !== "string" || !result.uuid.trim()) {
				message.error("未能核对该用户的身份信息，请重新确认封禁");
				return;
			}

			const banUserResult = await adminUpdateUserRoleController({ uid, uuid: result.uuid, newRoles: ["blocked"] });
			if (!banUserResult.success) {
				message.error(banUserResult.message || "封禁用户失败");
				return;
			}
			if (confirmedBanUid.value === uid) closeBanUserModal();
			message.success(`已封禁 UID ${uid} 的用户`);
			await getUserInfo();
		} catch {
			message.error("封禁请求失败，请刷新用户列表后确认结果");
		} finally {
			isBanUser.value = false;
		}
	}

	/**
	 * 核对并记录管理员选中的用户和当前头像。
	 * @param row 用户列表中的目标记录。
	 */
	function openRemoveAvatarModal(row: UserRow) {
		if (avatarTarget.value || isRemovingAvatar.value || !row.avatar?.trim()) return;
		const { uid, UUID, avatar, userNickname } = row;
		if (!Number.isSafeInteger(uid) || uid < 0 || typeof UUID !== "string" || !UUID.trim()) {
			message.error("未能核对该用户的身份信息，请刷新列表");
			return;
		}
		enteredAvatarUid.value = "";
		avatarTarget.value = { uid, UUID, avatar, userNickname };
	}

	/**
	 * 仅移除已确认用户的头像引用，保留其他资料和审核状态。
	 */
	async function removeAvatar() {
		const target = avatarTarget.value;
		if (!target || !isAvatarUidConfirmed.value || isRemovingAvatar.value) return;
		const matchesTarget = (row: UserRow) => row.uid === target.uid && row.UUID === target.UUID && row.avatar === target.avatar;
		if (!userList.value?.some(matchesTarget)) {
			avatarTarget.value = null;
			message.error("用户列表已变化，请重新确认要移除的头像");
			return;
		}

		isRemovingAvatar.value = true;
		try {
			const result = await adminEditUserInfo({ uid: target.uid, uuid: target.UUID, userInfo: { avatar: "" } });
			if (result.success !== true) {
				message.error("移除头像失败，请刷新列表后重试");
				return;
			}
			const row = userList.value?.find(matchesTarget);
			if (row) row.avatar = "";
			avatarTarget.value = null;
			message.success(`已移除 UID ${target.uid} 的头像`);
		} catch {
			message.error("无法确认移除结果，请检查权限和网络后刷新列表");
		} finally {
			isRemovingAvatar.value = false;
		}
	}

	/**
	 * 清空用户信息
	 */
	async function clearUserInfo() {
		const target = clearTarget.value;
		if (!target || !isClearUidConfirmed.value || !isShowClearUserInfoModal.value || isClearingUserInfo.value) return;
		isClearingUserInfo.value = true;
		try {
			const clearUserInfoResult = await adminClearUserInfo(target);
			if (!clearUserInfoResult.success) {
				message.error("清除用户信息失败");
				return;
			}
			if (clearTarget.value === target) closeClearUserInfoModal();
			message.success("清除用户信息成功");
			await getUserInfo();
		} catch {
			message.error("清除请求失败，请刷新列表后核对结果");
		} finally {
			isClearingUserInfo.value = false;
		}
	}

	/**
	 * 编辑用户信息
	 */
	async function editUserInfo() {
		if (!isShowEditUserInfoModal.value || isEditingUserInfo.value) return;
		if (editUserInfoData.userNickname === "" || editUserInfoData.username === "") {
			message.error("昵称和用户名不能为空");
			return;
		}
		isEditingUserInfo.value = true;
		const editUserInfoRequest: AdminEditUserInfoRequestDto = {
			uid: editUserInfoData.uid,
			uuid: editUserInfoData.uuid,
			userInfo: {
				userNickname: editUserInfoData.userNickname,
				username: editUserInfoData.username,
				signature: editUserInfoData.signature ?? "",
				// userBirthday: editUserInfoData.userBirthday ?? "",
				gender: editUserInfoData.gender,
				isUpdatedAfterReview: editUserInfoData.isUpdatedAfterReview,
			},
		};
		try {
			const editUserInfoResult = await adminEditUserInfo(editUserInfoRequest);
			if (!editUserInfoResult.success) {
				message.error("修改用户信息失败");
				return;
			}
			message.success("修改用户信息成功");
			if (editUserInfoData.uuid === editUserInfoRequest.uuid) closeEditUserInfoModal();
			await getUserInfo();
		} catch {
			message.error("修改请求失败，请刷新列表后核对结果");
		} finally {
			isEditingUserInfo.value = false;
		}
	}

	/**
	 * 刷新编辑用户信息
	 */
	function refreshEditUserInfo(row: UserRow) {
		if (!Number.isSafeInteger(row.uid) || row.uid < 0 || typeof row.UUID !== "string" || !row.UUID.trim()) {
			message.error("未能核对该用户的身份信息，请刷新列表");
			return;
		}
		Object.assign(editUserInfoData, {
			uid: row.uid,
			uuid: row.UUID,
			email: row.email,
			userNickname: row.userNickname,
			username: row.username,
			signature: row.signature,
			userBirthday: row.userBirthday,
			gender: row.gender,
			isUpdatedAfterReview: row.isUpdatedAfterReview,
		});
		isShowEditUserInfoModal.value = true;
	}

	/**
	 * 打开清空用户信息的确认表单
	 * @param row 选中的用户资料
	 */
	function openClearUserInfoModal(row: UserRow) {
		if (!Number.isSafeInteger(row.uid) || row.uid < 0 || typeof row.UUID !== "string" || !row.UUID.trim()) {
			message.error("未能核对该用户的身份信息，请刷新列表");
			return;
		}
		clearTarget.value = { uid: row.uid, uuid: row.UUID };
		enteredClearUid.value = "";
		isShowClearUserInfoModal.value = true;
	}

	/**
	 * 关闭删除用户信息的表单，并清除正在删除的用户信息
	 */
	function closeClearUserInfoModal() {
		isShowClearUserInfoModal.value = false;
		clearTarget.value = null;
	}

	/**
	 * 打开封禁用户的确认表单
	 * @param uid 目标用户的公开 UID
	 */
	function openBanUserModal(uid: number) {
		if (!Number.isSafeInteger(uid) || uid < 0) return;
		banUid.value = uid;
		enteredBanUid.value = "";
		isShowBanUserModal.value = true;
	}

	/**
	 * 关闭封禁用户信息的表单，并清除正在封禁的用户信息
	 */
	function closeBanUserModal() {
		isShowBanUserModal.value = false;
		banUid.value = null;
	}

	/**
	 * 关闭编辑用户信息的表单，并清除正在编辑的用户信息
	 */
	function closeEditUserInfoModal() {
		isShowEditUserInfoModal.value = false;
	}

	onMounted(() => { getUserInfo(); });
	onBeforeUnmount(closeBanUserModal);
</script>

<template>
	<div class="container">
		<PageHeading>KIRAKIRA 用户管理</PageHeading>
		<NSpace align="center" justify="space-between">
			<NCollapse class="mlb-4">
				<NCollapseItem title="使用说明">
					<NP>排序选项</NP>
					<NUl>
						<NLi>点击 UID, 昵称, 注册时间可以对表格排序</NLi>
						<NLi>再次点击可以切换“升序”及“降序”</NLi>
						<NLi>默认以 UID 升序排列</NLi>
					</NUl>
					<NP>操作</NP>
					<NUl>
						<NLi>点击编辑按钮可以编辑用户信息，保存前请核对用户的 UID</NLi>
						<NLi>选择“移除头像”并输入用户的 UID，仅移除头像，保留其他资料和审核状态</NLi>
						<NLi>点击封禁按钮可以封禁用户，输入用户的 UID 来确认封禁</NLi>
						<NLi>点击删除按钮可以删除用户信息，输入用户的 UID 来确认删除</NLi>
					</NUl>
					<NP>在编辑页面里你可以编辑用户的信息<br />但在修改前请慎重考虑是否符合规范</NP>
				</NCollapseItem>
			</NCollapse>
			<NFlex align="center" justify="right">
				<NInputNumber v-model:value="searchUserUid" placeholder="要查询的用户的 UID" :showButton="false" />
				<NButton @click="getUserInfo()"><template #icon><Icon name="search" /></template>查询</NButton>
			</NFlex>
		</NSpace>

		<NDataTable
			:columns="columns"
			:data="tableRows"
			:pagination="false"
			:bordered="false"
			:rowKey="row => row.uid"
			:remote="true"
			@update:sorter="handleSorterChange"
		/>
		<NFlex justify="end" class="mbs-4">
			<NPagination
				:displayOrder="['quick-jumper', 'pages', 'size-picker']"
				:pageCount="userListPageCount"
				:page="pagination.page"
				:pageSize="pagination.pageSize"
				:pageSizes="pagination.pageSizes"
				:onUpdate:page="pagination.onChange"
				:onUpdate:pageSize="pagination.onUpdatePageSize"
				showQuickJumper
				showSizePicker
			/>
		</NFlex>

		<NModal
			v-model:show="isShowEditUserInfoModal"
			:maskClosable="false"
			preset="dialog"
			title="用户信息"
			:style="{ width: '800px' }"
		>
			<br />
			<NAlert type="warning" title="注意"><div>修改请慎重！</div></NAlert>
			<br />
			<NForm labelPlacement="left" labelWidth="100px">
				<NRow :gutter="24">

					<NCol :span="10">
						<NFormItem label="UID">
							<NInput :value="String(editUserInfoData.uid)" disabled />
						</NFormItem>
						<NFormItem label="邮箱">
							<NInput :value="editUserInfoData.email" disabled />
						</NFormItem>
						<NFormItem label="昵称">
							<NInput v-model:value="editUserInfoData.userNickname" />
						</NFormItem>
						<!-- TUDO: 日期选择器 -->
						<!-- <NFormItem label="出生日期">
							<NDatePicker
								v-model:value="editUserInfoData.userBirthday"
								type="date"
								style="width: 100%"
							/>
						</NFormItem> -->

					</NCol>

					<NCol :span="14">
						<NFormItem label="用户名">
							<NInput v-model:value="editUserInfoData.username" />
						</NFormItem>
						<NFormItem label="简介">
							<NInput
								v-model:value="editUserInfoData.signature"
								type="textarea"
								:autosize="{ minRows: 3, maxRows: 5 }"
							/>
						</NFormItem>
					</NCol>
				</NRow>

				<NRow :gutter="24">
					<NCol :span="12">
						<NFormItem label="性别">
							<NRadioGroup v-model:value="editUserInfoData.gender">
								<NSpace>
									<NRadio value="male">男</NRadio>
									<NRadio value="female">女</NRadio>
								</NSpace>
							</NRadioGroup>
						</NFormItem>
					</NCol>
					<NCol :span="12">
						<NFormItem label="是否未审核">
							<NSwitch v-model:value="editUserInfoData.isUpdatedAfterReview" />
						</NFormItem>
					</NCol>
				</NRow>
			</NForm>

			<template #action>
				<NButton @click="closeEditUserInfoModal">放弃更改</NButton>
				<NPopconfirm
					@negativeClick="message.info(`$(editUserInfoData.userBirthday)`)"
					@positiveClick="editUserInfo()"
				>
					<template #trigger>
						<NButton
							:disabled="editUserInfoData.email === '' || editUserInfoData.userNickname === '' || editUserInfoData.username === ''"
							:loading="isEditingUserInfo"
							type="warning"
							:secondary="true"
						>
							保存
						</NButton>
					</template>
					你确定要保存吗？
				</NPopconfirm>
			</template>
		</NModal>

		<NModal
			:show="!!avatarTarget"
			:maskClosable="false"
			:closable="!isRemovingAvatar"
			:closeOnEsc="!isRemovingAvatar"
			preset="dialog"
			type="warning"
			title="移除用户头像"
			@update:show="avatarTarget = null"
		>
			<NFlex v-if="avatarTarget" align="center" class="mlb-4">
				<NAvatar round :size="56" :src="avatarPreview || '/assets/avatar.svg#person'" fallbackSrc="/assets/avatar.svg#person" />
				<div class="flex-1 min-w-0 break-all">
					<strong>{{ avatarTarget.userNickname || "未设置昵称" }}</strong>
					<div>UID {{ avatarTarget.uid }}</div>
				</div>
			</NFlex>
			<NP>仅移除头像，保留其他资料、审核状态和原始图片文件。</NP>
			<NFormItem label="请输入该用户的 UID 以确认移除">
				<NInput v-model:value="enteredAvatarUid" placeholder="用户 UID" :disabled="isRemovingAvatar" />
			</NFormItem>
			<template #action>
				<NButton :disabled="isRemovingAvatar" @click="avatarTarget = null">取消</NButton>
				<NButton :disabled="!isAvatarUidConfirmed" :loading="isRemovingAvatar" type="warning" @click="removeAvatar">确认移除</NButton>
			</template>
		</NModal>

		<NModal
			v-model:show="isShowClearUserInfoModal"
			:maskClosable="false"
			preset="dialog"
			:title="`确认要删除该用户信息吗？`"
		>
			<br />
			<NFormItem :label="`请输入用户的 UID（${clearTarget?.uid}）以确认删除`">
				<NInput v-model:value="enteredClearUid" placeholder="用户 UID" />
			</NFormItem>

			<template #action>
				<NButton @click="closeClearUserInfoModal">算了</NButton>
				<NButton :disabled="!isClearUidConfirmed" :loading="isClearingUserInfo" type="warning" :secondary="true" @click="clearUserInfo()">确认删除</NButton>
			</template>
		</NModal>

		<NModal
			v-model:show="isShowBanUserModal"
			:maskClosable="false"
			preset="dialog"
			:title="`确认要封禁该用户吗？`"
		>
			<br />
			<NFormItem :label="`请输入用户的 UID（${banUid}）以确认封禁`">
				<NInput v-model:value="enteredBanUid" placeholder="用户 UID" />
			</NFormItem>

			<template #action>
				<NButton @click="closeBanUserModal">算了</NButton>
				<NButton :disabled="confirmedBanUid === null" :loading="isBanUser" type="warning" :secondary="true" @click="banUser()">确认封禁</NButton>
			</template>
		</NModal>

	</div>
</template>
