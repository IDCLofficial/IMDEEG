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

	const switchMode = () => {
		router.push(isFinding ? "/skill-up" : "/skill-up?find");
	};

	if (editId) {
		return <EditRegistration registrationId={editId} />;
	}

	return (
		<>
			<div className='skillup-mode-switch'>
				{isFinding ? (
					registrationOpen ? (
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
			) : registrationOpen ? (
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
