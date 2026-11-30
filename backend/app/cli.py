import asyncio
from datetime import UTC, datetime

import click
from redis.exceptions import RedisError
from sqlalchemy import select

from app.auth.notices import MFA_DISABLED, PASSWORD_CHANGED, queue_account_notice
from app.auth.passwords import password_problem
from app.auth.session_store import SessionStore
from app.core.config import settings
from app.core.security import hash_password
from app.db.session import AsyncSessionLocal
from app.organizations.models import Organization
from app.organizations.service import audit, join_organization
from app.tenancy import bypass_scope
from app.users.models import User


@click.group()
def cli():
    """Administrative commands for Infinity Scheduler."""


@cli.command()
@click.option("--email", prompt="Admin Email", help="The administrator email address")
@click.option(
    "--password", prompt=True, hide_input=True, confirmation_prompt=True, help="Admin Password"
)
@click.option("--name", default="Super Admin", help="Full Name")
@click.option(
    "--organization",
    "organization_slug",
    default=None,
    help="Organisation web name (defaults to DEFAULT_ORGANIZATION_SLUG)",
)
def seed_admin(email, password, name, organization_slug):
    """Create or reset an organisation administrator (emergency access or first setup)."""
    if not _password_ok(password, email):
        return

    async def _seed():
        async with AsyncSessionLocal() as session:
            await bypass_scope(session)
            slug = organization_slug or settings.DEFAULT_ORGANIZATION_SLUG
            organization = await session.scalar(
                select(Organization).where(Organization.slug == slug)
            )
            if organization is None:
                click.secho(f"No organisation with web name {slug!r}.", fg="red")
                return
            user = await session.scalar(select(User).where(User.email == email.strip().lower()))
            if user:
                click.echo(f"User {email} exists. Updating password and ensuring admin role.")
                user.password_hash = hash_password(password)
                user.is_active = True
                user.full_name = name
            else:
                click.echo(f"Creating new admin user: {email}")
                user = User(
                    email=email.strip().lower(),
                    password_hash=hash_password(password),
                    full_name=name,
                    is_active=True,
                    email_verified_at=datetime.now(UTC),
                )
                session.add(user)
                await session.flush()
            await join_organization(session, user=user, organization=organization, role="admin")
            audit(
                session,
                "member.admin_seeded",
                actor=None,
                organization_id=organization.id,
                email=user.email,
            )
            await session.commit()
            click.secho(f"{email} is an administrator of {organization.name}", fg="green")

    asyncio.run(_seed())


@cli.command("create-platform-owner")
@click.option(
    "--email", prompt="Owner Email", help="A separate account just for running the platform"
)
@click.option("--password", prompt=True, hide_input=True, confirmation_prompt=True)
@click.option("--name", default="Platform owner", help="Full Name")
def create_platform_owner(email, password, name):
    """Create (or reset) the Infinity Scheduler owner account that approves organisations."""
    if not _password_ok(password, email):
        return

    async def _create():
        async with AsyncSessionLocal() as session:
            user = await session.scalar(select(User).where(User.email == email.strip().lower()))
            if user is None:
                user = User(
                    email=email.strip().lower(),
                    full_name=name,
                    is_active=True,
                    email_verified_at=datetime.now(UTC),
                )
                session.add(user)
            user.password_hash = hash_password(password)
            user.is_platform_owner = True
            user.is_active = True
            await session.flush()
            audit(session, "platform_owner.created", actor=None, email=user.email)
            await session.commit()
            click.secho(
                f"{email} is a platform owner. Sign in, then turn on two-step sign-in "
                "(required in production).",
                fg="green",
            )

    asyncio.run(_create())


@cli.command()
@click.option(
    "--email", prompt="User Email", help="Email of the user whose password is to be reset"
)
@click.option(
    "--password", prompt=True, hide_input=True, confirmation_prompt=True, help="New Password"
)
def reset_password(email, password):
    """Emergency reset for any user (e.g. when email delivery is down). Signs them out everywhere."""
    if not _password_ok(password, email):
        return

    async def _reset():
        async with AsyncSessionLocal() as session:
            user = await session.scalar(select(User).where(User.email == email.strip().lower()))
            if not user:
                click.secho(f"Error: User with email {email} was not found.", fg="red")
                return
            user.password_hash = hash_password(password)
            user.password_changed_at = datetime.now(UTC)
            queue_account_notice(session, user, PASSWORD_CHANGED)
            await session.commit()
            await _sign_out_everywhere(user)
            click.secho(f"Successfully updated password for {email}", fg="green")

    asyncio.run(_reset())


@cli.command("generate-vapid-keys")
def generate_vapid_keys():
    """Print a new Web Push key pair for VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY."""
    from app.notifications.push import generate_vapid_keys as new_keys

    public, private = new_keys()
    click.echo("Add these to your .env (keep the private key secret; never commit it):")
    click.echo(f"VAPID_PUBLIC_KEY={public}")
    click.echo(f"VAPID_PRIVATE_KEY={private}")
    click.echo("Changing the keys later means every device has to turn notifications on again.")


@cli.command("reset-mfa")
@click.option(
    "--email",
    prompt="User Email",
    help="Account that lost its authenticator app and recovery codes",
)
def reset_mfa(email):
    """Emergency: turn off two-step sign-in for a user who lost both their phone and recovery codes."""

    async def _reset():
        async with AsyncSessionLocal() as session:
            user = await session.scalar(select(User).where(User.email == email.strip().lower()))
            if not user:
                click.secho(f"Error: User with email {email} was not found.", fg="red")
                return
            user.mfa_secret_encrypted = None
            user.mfa_enabled_at = None
            user.mfa_recovery_code_hashes = None
            queue_account_notice(session, user, MFA_DISABLED)
            await session.commit()
            await _sign_out_everywhere(user)
            click.secho(
                f"Two-step sign-in turned off for {email}. Ask them to set it up again.", fg="green"
            )

    asyncio.run(_reset())


def _password_ok(password: str, email: str) -> bool:
    problem = password_problem(password, email=email)
    if problem:
        click.secho(f"Password not accepted: {problem}", fg="red")
        return False
    return True


async def _sign_out_everywhere(user: User) -> None:
    try:
        await SessionStore.destroy_user_sessions(user.id)
    except RedisError:
        click.secho(
            "Warning: could not reach Redis to sign the user out of existing sessions.", fg="yellow"
        )


@cli.command()
@click.option("--email", prompt="Instructor Email", help="Instructor's email address")
@click.option(
    "--password", prompt=True, hide_input=True, confirmation_prompt=True, help="Instructor Password"
)
@click.option("--name", prompt="Display Name", help="Public instructor name")
@click.option(
    "--timezone",
    default="Asia/Kolkata",
    help="Timezone identifier (e.g. Asia/Kolkata, America/New_York)",
)
def create_instructor(email, password, name, timezone, organization_slug=None):
    """Create a coach account with a profile in an organisation."""

    async def _create():
        async with AsyncSessionLocal() as session:
            await bypass_scope(session)
            if await session.scalar(select(User).where(User.email == email.strip().lower())):
                click.secho(f"Error: User with email {email} already exists.", fg="red")
                return
            slug = organization_slug or settings.DEFAULT_ORGANIZATION_SLUG
            organization = await session.scalar(
                select(Organization).where(Organization.slug == slug)
            )
            if organization is None:
                click.secho(f"No organisation with web name {slug!r}.", fg="red")
                return
            user = User(
                email=email.strip().lower(),
                password_hash=hash_password(password),
                full_name=name,
                is_active=True,
                email_verified_at=datetime.now(UTC),
            )
            session.add(user)
            await session.flush()
            await join_organization(
                session,
                user=user,
                organization=organization,
                role="coach",
                display_name=name,
                timezone=timezone,
            )
            await session.commit()
            click.secho(
                f"Successfully created coach {name} ({email}) in {organization.name}",
                fg="green",
            )

    asyncio.run(_create())


if __name__ == "__main__":
    cli()
