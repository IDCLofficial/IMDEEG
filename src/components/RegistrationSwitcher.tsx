"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { RegistrationForm } from "@/components/RegistrationForm";
import { LookupForm } from "@/components/LookupForm";
import { EditRegistration } from "@/components/EditRegistration";

export function RegistrationSwitcher({ registrationOpen = true }: { registrationOpen?: boolean }) {
	const searchParams = useSearchParams();
	const router = useRouter();

	const editId = searchParams.get("id");
	const isFinding = searchParams.has("find");
	const allowRegistration = searchParams.get("allow") === "true";
	const canRegister = registrationOpen || allowRegistration;

	const switchMode = () => {
		const params = new URLSearchParams();
		if (!isFinding) params.set("find", "");
		if (canRegister) params.set("allow", "true");

		const query = params.toString();
		router.push(query ? `/skill-up?${query}` : "/skill-up");
	};

	if (editId) {
		return <EditRegistration registrationId={editId} />;
	}

	return (
		<>
			<div className='skillup-mode-switch'>
				{isFinding ? (
					canRegister ? (
						<button type='button' onClick={switchMode}>
							New applicant? Register here
						</button>
					) : null
				) : (
					<button type='button' onClick={switchMode}>
						Already registered? Find your registration
					</button>
				)}
			</div>

			{isFinding ? (
				<LookupForm />
			) : canRegister ? (
				<RegistrationForm />
			) : (
				<div className='skillup-notice' role='status'>
					<strong>Registration is currently closed.</strong>
					<p>If you have already registered, use “Find your registration” to review your details.</p>
				</div>
			)}
		</>
	);
}
