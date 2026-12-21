"""Create or reset the TAQVION HMS founder account password in MongoDB.

Usage (from inside backend/ with MONGO_URL, DB_NAME, and JWT_SECRET set):
    python reset_founder.py
    python reset_founder.py --email founder@yourdomain.com
"""

import argparse
import asyncio
import getpass
import os
import sys
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

from core import client, db, hash_pw, iso, new_id  # noqa: E402


async def run(email: str, password: str) -> None:
    email = email.strip().lower()
    if not email or "@" not in email:
        raise SystemExit("Error: A valid founder email is required.")
    if len(password) < 8:
        raise SystemExit("Error: Password must be at least 8 characters.")

    existing = await db.users.find_one({"email": email, "role": "founder"})
    if existing:
        await db.users.update_one(
            {"id": existing["id"]},
            {
                "$set": {"password_hash": hash_pw(password), "active": True},
                "$inc": {"session_version": 1},
            },
        )
        print(f"Founder password updated for {email}. Existing sessions were revoked.")
    else:
        await db.users.insert_one(
            {
                "id": new_id(),
                "tenant_id": None,
                "email": email,
                "name": "TAQVION Founder",
                "role": "founder",
                "password_hash": hash_pw(password),
                "active": True,
                "mfa_enabled": False,
                "session_version": 0,
                "created_at": iso(),
            }
        )
        print(f"Founder account created for {email}.")
    client.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Set or reset TAQVION HMS founder credentials.")
    parser.add_argument("--email", default=os.environ.get("FOUNDER_EMAIL", ""), help="Founder email address")
    parser.add_argument("--password", default="", help="New password (if omitted, you will be prompted securely)")
    args = parser.parse_args()

    email = args.email.strip()
    if not email:
        email = input("Founder email: ").strip()

    password = args.password
    if not password:
        password = getpass.getpass("New founder password (min 8 chars): ")
        confirm = getpass.getpass("Confirm new password: ")
        if password != confirm:
            sys.exit("Error: Passwords do not match.")

    asyncio.run(run(email, password))


if __name__ == "__main__":
    main()
