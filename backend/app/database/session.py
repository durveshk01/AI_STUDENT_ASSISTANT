from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker, declarative_base
from app.core.config import settings

is_postgres = settings.DATABASE_URL.startswith("postgresql")
connect_args = {"connect_timeout": 10} if is_postgres else {}
engine_kwargs = {"pool_size": 5, "max_overflow": 5} if is_postgres else {}
engine = create_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    connect_args=connect_args,
    **engine_kwargs,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
