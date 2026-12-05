import argparse
from getpass import getpass

from .auth import create_admin, create_user
from .db import database
from .schema import require_current_schema


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("email")
    parser.add_argument("--role", choices=["user", "admin"], default="user")
    parser.add_argument("--points", type=int, default=0)
    args = parser.parse_args()
    if args.points < 0:
        parser.error("积分不能小于零")
    engine, sessions = database()
    require_current_schema(engine)
    with sessions.begin() as db:
        password = getpass("密码: ")
        if args.role == "admin":
            if args.points:
                parser.error("管理员账号不使用积分")
            create_admin(db, args.email, password)
        else:
            create_user(db, args.email, password, args.points)


if __name__ == "__main__":
    main()
